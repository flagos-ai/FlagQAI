"""Build a temporary test entry for the isolated candidate snapshot."""
from pathlib import Path

SUITE = ':tests'
REPAIRS = 3


def test_paths(files):
    return sorted(p for p in files if p.endswith('.py') and
                  (Path(p).name.startswith('test_') or p.endswith('_test.py') or Path(p).name == 'test.py'))


def test_bundle(files):
    tests = test_paths(files)
    if not tests:
        raise ValueError('No tests found. Add a test_*.py file with a meaningful test for the requested behavior.')
    if len(files) >= 64:
        raise ValueError('Test discovery needs one free file slot. Use up to 63 project files.')
    entry = '_flagqai_tests.py'
    while entry.casefold() in {path.casefold() for path in files}:
        entry = '_' + entry
    return entry, {**files, entry: 'paths = ' + repr(tests) + '\n' + DRIVER}


# Run only inside the existing isolated Python worker, never in the service.
DRIVER = r"""
import os, sys, importlib.util
os.environ["PYTEST_DISABLE_PLUGIN_AUTOLOAD"] = "1"
if importlib.util.find_spec("pytest") is not None:
    import pytest
    class Results:
        count = 0
        def pytest_runtest_logreport(self, report):
            if report.when == "call" and report.passed:
                self.count += 1
    results = Results()
    code = pytest.main(["-q", "--tb=short", "-p", "no:cacheprovider", "--import-mode=importlib", "--", *paths], plugins=[results])
    if code:
        raise SystemExit("pytest failed or collected no tests (exit %s)" % code)
    passed = results.count
else:
    import inspect, unittest
    suite = unittest.TestSuite()
    for i, path in enumerate(paths):
        name = path[:-3].replace("/", ".")
        spec = importlib.util.spec_from_file_location(name, path)
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
        group = unittest.defaultTestLoader.loadTestsFromModule(module)
        for key, item in vars(module).items():
            if key.startswith("test_") and inspect.isfunction(item) and item.__module__ == name:
                if inspect.iscoroutinefunction(item):
                    raise RuntimeError("Async tests require an appropriate test runner: " + key)
                group.addTest(unittest.FunctionTestCase(item, description=path + ":" + key))
            if key.startswith("Test") and inspect.isclass(item) and item.__module__ == name and not issubclass(item, unittest.TestCase):
                raise RuntimeError("Install pytest for " + path + ":" + key)
        if not group.countTestCases():
            raise RuntimeError("No runnable tests in " + path)
        suite.addTests(group)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    if not result.wasSuccessful():
        raise SystemExit(1)
    passed = result.testsRun - len(result.skipped) - len(result.expectedFailures)
if passed <= 0:
    raise RuntimeError("No passing tests. Check discovery and skipped tests.")
print("FlagQAI tests passed:", passed)
"""
