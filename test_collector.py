# SPDX-License-Identifier: GPL-3.0-or-later

import unittest
from unittest.mock import patch

from collector import codex_quota, collect, copilot_quota, cursor_quota, openrouter_quota, UsageError


class QuotaTests(unittest.TestCase):
    def test_codex_labels_windows_by_duration_rather_than_slot(self):
        def labels(primary, secondary):
            return [limit.label for limit in codex_quota({
                "primary": {"usedPercent": 10, **primary},
                "secondary": {"usedPercent": 20, **secondary},
            })]

        self.assertEqual(labels({"windowDurationMins": 10080}, {"windowDurationMins": 300}),
                         ["Weekly window", "5-hour window"])
        self.assertEqual(labels({"windowDurationMins": 900}, {"windowDurationMins": 43200}),
                         ["15-hour window", "30-day window"])
        self.assertEqual(labels({}, {"windowDurationMins": None}),
                         ["5-hour window", "Weekly window"])

    def test_copilot_handles_exhausted_and_unlimited_windows(self):
        limits = copilot_quota({
            "quota_reset_date_utc": "2027-01-01T00:00:00Z",
            "quota_snapshots": {
                "premium_interactions": {"percent_remaining": 0},
                "chat": {"unlimited": True},
            },
        })
        self.assertEqual([limit.percent for limit in limits], [0, None])
        self.assertEqual(limits[0].reset.year, 2027)

    def test_openrouter_prefers_the_effective_budget(self):
        limits = openrouter_quota({"data": {
            "limit": 100, "limit_remaining": 90,
            "effective_budget": {"limit_usd": 50, "remaining_usd": 17.5},
        }})
        self.assertEqual(limits[0].percent, 35)
        self.assertEqual(limits[0].amount, "$17.50 left")

    def test_openrouter_without_a_cap_reports_spending(self):
        limits = openrouter_quota({"data": {"limit": None, "usage_monthly": 4.85}})
        self.assertIsNone(limits[0].percent)
        self.assertEqual(limits[0].amount, "$4.85 spent")

    def test_cursor_uses_on_demand_spend_of_exact_member(self):
        records = {"teamMemberSpend": [
            {"email": "other@example.test", "spendCents": 8300},
            {"email": "member@example.test", "spendCents": 1250, "overallSpendCents": 8000,
             "effectivePerUserLimitDollars": 25},
        ]}
        limit, = cursor_quota(records, "MEMBER@example.test")
        self.assertEqual(limit.percent, 50)
        self.assertEqual(limit.amount, "$12.50 left")
        with self.assertRaises(UsageError):
            cursor_quota(records, "example.test")

    def test_cursor_with_a_zero_dollar_cap_has_no_budget_remaining(self):
        limit, = cursor_quota({"teamMemberSpend": [
            {"email": "member@example.test", "spendCents": 0, "effectivePerUserLimitDollars": 0},
        ]}, "member@example.test")
        self.assertEqual(limit.percent, 0)

    @patch("collector.request_json")
    def test_missing_credentials_do_not_call_the_network(self, request):
        self.assertEqual(collect("openrouter", False), {"status": "signed-out"})
        self.assertEqual(collect("cursor", False, {"key": "test-key"}), {"status": "signed-out"})
        request.assert_not_called()


if __name__ == "__main__":
    unittest.main()
