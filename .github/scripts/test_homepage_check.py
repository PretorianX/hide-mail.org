"""Tests for the production homepage probe."""

import unittest

import homepage_check


HIDE_MAIL = """<!doctype html><html><head><title>Hide Mail</title></head>
<body><div id="root"></div></body></html>"""


class HomepageTests(unittest.TestCase):
    def test_live_document_shape_is_ok(self):
        result = homepage_check.evaluate(
            status=200,
            body=HIDE_MAIL,
            content_type="text/html",
            requested_url="https://hide-mail.org/",
            final_url="https://hide-mail.org/",
        )
        self.assertTrue(result["ok"])
        self.assertEqual(result["status"], 200)

    def test_http_error_is_not_ok(self):
        result = homepage_check.evaluate(
            status=503,
            body="upstream failed",
            content_type="text/plain",
            requested_url="https://hide-mail.org/",
            final_url="https://hide-mail.org/",
        )
        self.assertFalse(result["ok"])
        self.assertIn("503", result["detail"])

    def test_error_page_with_status_200_is_not_ok(self):
        body = "<html><head><title>502 Bad Gateway</title></head><body>502 Bad Gateway</body></html>"
        result = homepage_check.evaluate(
            status=200,
            body=body,
            content_type="text/html",
            requested_url="https://hide-mail.org/",
            final_url="https://hide-mail.org/",
        )
        self.assertFalse(result["ok"])
        self.assertIn("bad gateway", result["detail"].lower())

    def test_empty_body_is_not_ok(self):
        result = homepage_check.evaluate(
            status=200,
            body="  ",
            content_type="text/html",
            requested_url="https://hide-mail.org/",
            final_url="https://hide-mail.org/",
        )
        self.assertFalse(result["ok"])

    def test_redirect_to_another_host_is_not_ok(self):
        result = homepage_check.evaluate(
            status=200,
            body=HIDE_MAIL,
            content_type="text/html",
            requested_url="https://hide-mail.org/",
            final_url="https://example.com/",
        )
        self.assertFalse(result["ok"])
        self.assertIn("example.com", result["detail"])

    def test_json_error_payload_is_not_ok(self):
        result = homepage_check.evaluate(
            status=200,
            body='{"status":"error"}',
            content_type="application/json",
            requested_url="https://hide-mail.org/",
            final_url="https://hide-mail.org/",
        )
        self.assertFalse(result["ok"])

    def test_url_must_be_http(self):
        with self.assertRaises(homepage_check.HomepageError):
            homepage_check.validate_url("file:///etc/passwd")
        homepage_check.validate_url("https://hide-mail.org")

    def test_summary_includes_status(self):
        text = homepage_check.render_summary(
            {
                "ok": True,
                "status": 200,
                "url": "https://hide-mail.org",
                "final_url": "https://hide-mail.org/",
                "detail": "ok",
            }
        )
        self.assertIn("https://hide-mail.org", text)
        self.assertIn("200", text)
        self.assertIn("ok", text)


if __name__ == "__main__":
    unittest.main()
