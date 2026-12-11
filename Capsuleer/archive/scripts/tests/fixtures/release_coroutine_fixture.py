# trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0027 ARC-0009 TST-0010
"""Coroutine methods that the synchronous release runner must never certify."""
import unittest
import unittest as unit
from unittest import TestCase as BaseCase


class CoroutineFixture(unittest.TestCase):
    async def test_must_fail(self):
        self.fail("the coroutine body must not be silently skipped")


class ModuleAliasFixture(unit.TestCase):
    async def test_must_fail(self):
        self.fail("the aliased coroutine must not be certified")


class ImportedAliasFixture(BaseCase):
    async def test_must_fail(self):
        self.fail("the imported-base coroutine must not be certified")


class InheritedCoroutineFixture(CoroutineFixture):
    pass


class SyncBaseFixture(unittest.TestCase):
    def test_override(self):
        self.assertTrue(True)


class AsyncOverrideFixture(SyncBaseFixture):
    async def test_override(self):
        self.fail("an async override must hide the inherited synchronous test")


class SyncOverrideFixture(CoroutineFixture):
    def test_must_fail(self):
        self.assertTrue(True)


class ReturnedCoroutineFixture(unittest.TestCase):
    def test_returns_coroutine(self):
        return CoroutineFixture.test_must_fail(self)
