"""Exercise the production TDP clear dispatch without probing devices."""

import ast
from pathlib import Path
from types import ModuleType
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1] / "py_modules"
CLASSES = {
    "PowerDevice": "devices/power_device.py",
    "PowerStationDevice": "devices/power_station_device.py",
    "FirmwareAttributeDevice": "devices/firmware_attribute_device.py",
    "AsusDevice": "devices/asus/asus_device.py",
}
CLEAR_METHODS = {
    "set_tdp_unlimited",
    "_set_tdp_unlimited_auto",
    "_set_tdp_unlimited_via_cpu",
}


def load_clear_dispatch():
    """Keep real class ancestry and calls to super(), but omit hardware imports."""
    namespace = {"IDevice": object, "logger": Mock()}
    for name, filename in CLASSES.items():
        path = ROOT / filename
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        cls = next(node for node in tree.body if isinstance(node, ast.ClassDef) and node.name == name)
        cls.body = [
            node for node in cls.body
            if isinstance(node, ast.FunctionDef) and node.name in CLEAR_METHODS
        ]
        new_tree = ast.fix_missing_locations(ast.Module(body=[cls], type_ignores=[]))
        exec(compile(new_tree, str(path), "exec"), namespace)

    dispatch = ModuleType("tdp_backend")
    conf = ModuleType("conf_manager")
    conf.confManager = Mock()
    config = ModuleType("config")
    config.logger = Mock()
    path = ROOT / "tdp_backend.py"
    with patch.dict("sys.modules", {"conf_manager": conf, "config": config}):
        exec(compile(path.read_text(encoding="utf-8"), str(path), "exec"), dispatch.__dict__)
    return namespace, dispatch, conf.confManager


class TestTdpUnlock(unittest.TestCase):
    def setUp(self):
        self.classes, self.dispatch, self.settings = load_clear_dispatch()
        self.addCleanup(patch.stopall)
        patch.dict("sys.modules", {"tdp_backend": self.dispatch}).start()

    def device(self, name="AsusDevice", preference="auto", *, fa=False, wmi=False, ps=False, cpu=False):
        self.settings.getSettings.return_value = {"tdpBackend": preference}
        device = self.classes[name]()
        device._cpuManager = Mock()
        device._cpuManager.set_cpuTDP_unlimited.return_value = cpu
        device.supports_attribute_tdp = Mock(return_value=fa)
        device.supports_wmi_tdp = Mock(return_value=wmi)
        device.supports_power_station = Mock(return_value=ps)
        device._has_valid_power_station_tdp_range = Mock(return_value=ps)
        device._set_tdp_unlimited_via_fa = Mock(return_value=False)
        device._set_tdp_unlimited_via_asus_wmi = Mock(return_value=False)
        device._set_tdp_unlimited_via_power_station = Mock(return_value=False)
        return device

    def test_auto_returns_final_cpu_result(self):
        d = self.device("PowerDevice")
        cpu = d._cpuManager.set_cpuTDP_unlimited
        cpu.side_effect = [False, True]
        self.assertIs(d.set_tdp_unlimited(), False)
        self.assertIs(d.set_tdp_unlimited(), True)

    def test_auto_propagates_exhausted_fallback_chain(self):
        d = self.device(fa=True, wmi=True, ps=True)
        self.assertIs(d.set_tdp_unlimited(), False)
        d._set_tdp_unlimited_via_fa.assert_called_once_with()
        d._set_tdp_unlimited_via_asus_wmi.assert_not_called()
        d._set_tdp_unlimited_via_power_station.assert_called_once_with()
        d._cpuManager.set_cpuTDP_unlimited.assert_called_once_with()

    def test_auto_reports_higher_priority_backend_success_without_fallback(self):
        for kwargs, method in (
            ({"fa": True}, "_set_tdp_unlimited_via_fa"),
            ({"wmi": True}, "_set_tdp_unlimited_via_asus_wmi"),
            ({"ps": True}, "_set_tdp_unlimited_via_power_station"),
        ):
            with self.subTest(method=method):
                d = self.device(**kwargs)
                getattr(d, method).return_value = True
                self.assertIs(d.set_tdp_unlimited(), True)
                getattr(d, method).assert_called_once_with()
                d._cpuManager.set_cpuTDP_unlimited.assert_not_called()

    def test_failed_wmi_can_succeed_at_existing_cpu_fallback(self):
        d = self.device(wmi=True, cpu=True)
        self.assertIs(d.set_tdp_unlimited(), True)
        d._set_tdp_unlimited_via_asus_wmi.assert_called_once_with()
        d._cpuManager.set_cpuTDP_unlimited.assert_called_once_with()

    def test_forced_backend_failure_does_not_clear_through_another_backend(self):
        d = self.device(preference="asus_wmi", fa=True, wmi=True, ps=True, cpu=True)
        self.assertIs(d.set_tdp_unlimited(), False)
        d._set_tdp_unlimited_via_asus_wmi.assert_called_once_with()
        d._set_tdp_unlimited_via_fa.assert_not_called()
        d._set_tdp_unlimited_via_power_station.assert_not_called()
        d._cpuManager.set_cpuTDP_unlimited.assert_not_called()


if __name__ == "__main__":
    unittest.main()
