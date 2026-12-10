"""Regression tests for PowerControl's scx_loader service mode (#122)."""

import builtins
import importlib.util
import json
import logging
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import tomllib
import types
import unittest
from unittest.mock import patch


MANAGER_PATH = (
    Path(__file__).resolve().parents[1] / "py_modules" / "sched_ext" / "manager.py"
)


def write_test_toml(config, out):
    """Serialize only the simple TOML fields used by these test fixtures."""
    lines = [f"default_sched = {json.dumps(config['default_sched'])}"]
    for name, options in config.get("scheds", {}).items():
        lines += [f"[scheds.{name}]", f"auto_mode = {json.dumps(options['auto_mode'])}"]
    out.write(("\n".join(lines) + "\n").encode("utf-8"))


class ScxLoaderIdempotenceTests(unittest.TestCase):
    def setUp(self):
        config = types.ModuleType("config")
        config.logger = logging.getLogger("test.scx_loader")
        utils = types.ModuleType("utils")
        utils.get_env = dict
        spec = importlib.util.spec_from_file_location("scx_loader_test_manager", MANAGER_PATH)
        self.module = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {"config": config, "utils": utils}):
            spec.loader.exec_module(self.module)
        self.manager = self.module.SchedExtManager()
        self.start_patch(patch.object(self.manager, "supports_sched_ext", return_value=True))

        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.config = self.directory / "scx_loader.toml"
        self.config.write_text(
            'default_sched = "scx_lavd"\n[scheds.scx_lavd]\nauto_mode = ["--old"]\n',
            encoding="utf-8",
        )
        self.temp_files = []
        real_temp_file = tempfile.NamedTemporaryFile
        real_exists = self.module.os.path.exists

        def temp_config(*args, **kwargs):
            f = real_temp_file(*args, dir=self.directory, **kwargs)
            self.temp_files.append(Path(f.name))
            return f

        def map_config(path):
            if path == "/etc/scx_loader.toml":
                return self.config
            if path == "/etc/scx_loader/config.toml":
                return self.directory / "scx_loader" / "config.toml"
            return path

        self.start_patch(patch.object(self.module.tempfile, "NamedTemporaryFile", temp_config))
        self.start_patch(patch.object(
            self.module.os.path, "exists", lambda path: real_exists(map_config(path)),
        ))
        self.start_patch(patch.object(
            self.module, "open",
            lambda path, *args, **kwargs: builtins.open(map_config(path), *args, **kwargs),
            create=True,
        ))
        self.active = True
        self.enabled = True
        self.copy_fails_once = False
        self.restart_fails_once = False
        self.writes = 0
        self.restarts = 0

        def system_command(cmd, **kwargs):
            if cmd == ["systemctl", "is-enabled", "scx_loader.service"]:
                return subprocess.CompletedProcess(cmd, int(not self.enabled))
            if cmd == ["systemctl", "is-active", "scx_loader.service"]:
                return subprocess.CompletedProcess(cmd, int(not self.active))
            if cmd[:2] == ["sudo", "mkdir"]:
                return subprocess.CompletedProcess(cmd, 0)
            if cmd[:2] == ["sudo", "cp"]:
                self.writes += 1
                if self.copy_fails_once:
                    self.copy_fails_once = False
                    raise subprocess.CalledProcessError(1, cmd)
                destination = map_config(cmd[3])
                self.assertEqual(destination, self.config)
                shutil.copyfile(cmd[2], destination)
                return subprocess.CompletedProcess(cmd, 0)
            if cmd == ["systemctl", "restart", "scx_loader.service"]:
                self.restarts += 1
                if self.restart_fails_once:
                    self.restart_fails_once = False
                    raise subprocess.CalledProcessError(1, cmd)
                self.active = True
                return subprocess.CompletedProcess(cmd, 0)
            raise AssertionError(f"Unexpected command: {cmd}")

        self.start_patch(patch.object(self.module.subprocess, "run", system_command))

    def start_patch(self, p):
        self.addCleanup(p.stop)
        return p.start()

    def apply(self, param, *, toml=False):
        # Run both optional-dependency paths even when CI lacks tomli_w.
        modules = {
            "tomli": tomllib if toml else None,
            "tomli_w": types.SimpleNamespace(dump=write_test_toml) if toml else None,
        }
        with patch.dict(sys.modules, modules):
            self.manager.set_sched_ext("scx_lavd", param)
        self.assertTrue(all(not file.exists() for file in self.temp_files))

    def test_unchanged_repeated_fallback_does_not_copy_or_restart(self):
        for _ in range(3):
            self.apply("--old")
        self.assertEqual((self.writes, self.restarts), (0, 0))

    def test_unchanged_toml_keeps_comments_and_formatting(self):
        before = b'# keep this comment\ndefault_sched="scx_lavd"\n'
        before += b'[scheds.scx_lavd]\nauto_mode=["--old"]\n'
        self.config.write_bytes(before)
        self.apply("--old", toml=True)
        self.assertEqual((self.writes, self.restarts), (0, 0))
        self.assertEqual(self.config.read_bytes(), before)

    def test_changed_parameter_is_written_and_restarts_once(self):
        self.apply('--new "two words"', toml=True)
        self.apply('--new "two words"', toml=True)
        self.assertEqual((self.writes, self.restarts), (1, 1))
        config = tomllib.loads(self.config.read_text(encoding="utf-8"))
        self.assertEqual(config["scheds"]["scx_lavd"]["auto_mode"], ["--new", "two words"])

    def test_same_config_but_inactive_enabled_service_restarts_without_copy(self):
        self.active = False
        self.apply("--old")
        self.apply("--old")
        self.assertEqual((self.writes, self.restarts), (0, 1))

    def test_retry_failed_restart_even_if_service_still_reports_active(self):
        self.restart_fails_once = True
        with self.assertLogs("test.scx_loader", level="ERROR"):
            self.apply("--new")
        self.apply("--new")
        self.apply("--new")
        self.assertEqual((self.writes, self.restarts), (1, 2))

    def test_failed_copy_does_not_restart_and_next_call_retries(self):
        self.copy_fails_once = True
        with self.assertLogs("test.scx_loader", level="ERROR"):
            self.apply("--new")
        self.assertEqual((self.writes, self.restarts), (1, 0))
        self.apply("--new")
        self.apply("--new")
        self.assertEqual((self.writes, self.restarts), (2, 1))


if __name__ == "__main__":
    unittest.main()
