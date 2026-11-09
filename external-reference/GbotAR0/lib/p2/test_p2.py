"""P2 face looks cite the package and do not pass the gate."""
from __future__ import annotations

import unittest

from p2.play import ACTIONS, DOCS, MANIFEST_SHA, PKG, manifest_ok, render_app, render_domain, render_tunnel


class P2PlayTest(unittest.TestCase):
    def test_package_frozen(self):
        self.assertTrue(manifest_ok())
        self.assertTrue((PKG / "docs" / "OWNER_MANUAL.md").is_file())
        self.assertEqual(len(DOCS), 7)
        self.assertEqual(len(ACTIONS), 7)

    def test_tunnel_cites_not_body(self):
        text = render_tunnel()
        self.assertIn(MANIFEST_SHA, text)
        self.assertIn("docs/OWNER_MANUAL.md", text)
        self.assertIn("docs/operations/P2_EXECUTE.MANUAL.md", text)
        self.assertNotIn("iCloud copy is not this source", text)
        self.assertNotIn("What you are doing", text)
        self.assertIn("p2Pass=false", text)

    def test_domain_is_owner_plus_three(self):
        text = render_domain()
        self.assertIn("D1", text)
        self.assertIn("D4", text)
        self.assertIn("does not qualify", text)

    def test_app_head_is_rfi_until_a_receipt_closes_it(self):
        text = render_app()
        self.assertIn("NOW", text)
        self.assertIn("p2 open execute", text)
        self.assertIn("p2Pass=false", text)
        self.assertIn("STOP lane-send", text)
        self.assertIn("STOP triad-fire", text)


if __name__ == "__main__":
    unittest.main()
