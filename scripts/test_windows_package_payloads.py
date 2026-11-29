"""Corruption checks for the package inspector's narrowly allowed bundle tag."""

import argparse
import hashlib
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('windows_packages', Path(__file__).with_name('verify-windows-packages.py'))
packages = importlib.util.module_from_spec(spec)
spec.loader.exec_module(packages)


class PackageIdentityTests(unittest.TestCase):
    prefix = b'__TAURI_BUNDLE_TYPE_VAR_'

    def variants(self):
        # A second, non-patchable NSS string models the comparison constant in
        # the actual executable. It must remain part of the full-byte check.
        before = b'owned header' + self.prefix + b'UNK' + self.prefix + b'NSS' + b'owned code'
        msi = before.replace(self.prefix+b'UNK', self.prefix+b'MSI', 1)
        nsis = before.replace(self.prefix+b'UNK', self.prefix+b'NSS', 1)
        return before, msi, nsis

    def test_only_the_single_expected_tag_changes(self):
        before, msi, nsis = self.variants()
        result = packages.app_variants(msi, nsis, nsis)
        self.assertTrue(result['allOtherBytesIdentical'])
        self.assertEqual(result['bytesReplaced'], 3)
        self.assertEqual(result['normalizedSha256'], hashlib.sha256(before).hexdigest())

    def test_a_changed_payload_byte_is_rejected(self):
        _, msi, nsis = self.variants()
        with self.assertRaises(AssertionError):
            packages.app_variants(msi[:-1]+b'X', nsis, nsis)

    def test_a_restored_unpatched_build_output_is_supported(self):
        before, msi, nsis = self.variants()
        result = packages.app_variants(msi, nsis, before)
        self.assertEqual(result['finalBuildOutputTag'], 'UNK')
        self.assertEqual(result['normalizedSha256'], hashlib.sha256(before).hexdigest())

    def test_two_changed_tag_fields_are_rejected(self):
        _, msi, nsis = self.variants()
        msi = msi.replace(self.prefix+b'NSS', self.prefix+b'MSI')
        with self.assertRaises(AssertionError):
            packages.app_variants(msi, nsis, nsis)

    def test_an_unrecognized_tag_is_rejected(self):
        _, msi, nsis = self.variants()
        with self.assertRaises(AssertionError):
            packages.app_variants(msi.replace(b'VAR_MSI', b'VAR_BAD'), nsis, nsis)

    def test_a_different_final_build_output_is_rejected(self):
        _, msi, nsis = self.variants()
        with self.assertRaises(AssertionError):
            packages.app_variants(msi, nsis, nsis+b'changed')

    def test_a_same_length_source_mutation_is_rejected(self):
        _, msi, nsis = self.variants()
        with self.assertRaises(AssertionError):
            packages.app_variants(msi, nsis, nsis[:-1]+b'X')

    def test_evidence_prefix_cannot_escape_the_output_directory(self):
        self.assertEqual(packages.evidence_prefix('v74-arm64-audit-a'), 'v74-arm64-audit-a')
        self.assertEqual(packages.evidence_prefix('v75-x64-audit-a'), 'v75-x64-audit-a')
        for value in ['../outside', 'v74-x64-../outside', 'v73-x64-a', 'v74-x64-a.json']:
            with self.assertRaises(argparse.ArgumentTypeError):
                packages.evidence_prefix(value)

    def test_both_documented_msi_file_reference_forms_are_valid(self):
        self.assertTrue(packages.msi_uri_command('"[#Path]" "%1"', 'Path'))
        self.assertTrue(packages.msi_uri_command('"[!Path]" "%1"', 'Path'))

    def test_uri_registration_cannot_inject_another_program_or_argument(self):
        for value in ['"[#Other]" "%1"', 'cmd /c "[!Path]" "%1"',
                      '"[!Path]" "%1" --unregister-context', '"[!Path]" %1',
                      '[!Path] "%1"', '"[!Path]" "%2"']:
            self.assertFalse(packages.msi_uri_command(value, 'Path'), value)


if __name__ == '__main__':
    unittest.main()
