# trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0027 TST-0010
"""Deferred test bodies must never count as passing release regressions."""
import unittest
import unittest as unit
from unittest import TestCase as BaseCase


class DeferredFixture(unittest.TestCase):
    def test_generator(self):
        self.fail("the generator body must execute")
        yield None

    def test_yield_from(self):
        self.fail("the yield-from body must execute")
        yield from ()

    async def test_async_generator(self):
        self.fail("the async-generator body must execute")
        yield None


class ModuleAliasFixture(unit.TestCase):
    def test_generator(self):
        self.fail("the aliased generator body must execute")
        yield None


class ImportedAliasFixture(BaseCase):
    def test_yield_from(self):
        self.fail("the imported-base generator body must execute")
        yield from ()


class InheritedFixture(DeferredFixture):
    pass


class SyncFixture(unittest.TestCase):
    def test_generator(self):
        self.assertEqual(1 + 1, 2)

    def test_yield_from(self):
        self.assertEqual(1 + 1, 2)

    def test_async_generator(self):
        self.assertEqual(1 + 1, 2)


class DeferredOverrideFixture(SyncFixture):
    def test_generator(self):
        self.fail("a generator override must hide the synchronous test")
        yield None

    def test_yield_from(self):
        self.fail("a yield-from override must hide the synchronous test")
        yield from ()

    async def test_async_generator(self):
        self.fail("an async-generator override must hide the synchronous test")
        yield None


class SyncOverrideFixture(DeferredFixture):
    def test_generator(self):
        self.assertEqual(1 + 1, 2)


class InnerHelpersFixture(unittest.TestCase):
    def test_inner_helpers(self):
        def generator():
            yield 2

        def delegating_generator():
            yield from generator()

        async def coroutine():
            return 2

        async def async_generator():
            yield 2

        class Helper:
            def generator(self):
                yield 2

        self.assertEqual(list(delegating_generator()), [2])
        self.assertEqual(list(Helper().generator()), [2])
        self.assertTrue(callable(coroutine) and callable(async_generator))


class ReturnedGeneratorFixture(unittest.TestCase):
    def test_returns_generator(self):
        return DeferredFixture.test_generator(self)
