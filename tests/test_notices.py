import unittest
from unittest.mock import patch

import notices


class NoticesTest(unittest.TestCase):
    def test_no_public_feed(self):
        with patch.object(notices, "_get") as get:
            for query in ({}, {"s": ["yf:MSFT"]}, {"s": ["invalid"]}):
                self.assertEqual(notices.handle(query)["items"], [])
            get.assert_not_called()

    def test_only_selected_etf_notices(self):
        with patch.object(notices, "_cached", side_effect=lambda key, ttl, read: read()), \
                patch.object(notices, "fetch_notices", return_value=[]) as fetch:
            result = notices.handle({"s": ["sh510300"], "etf": ["1"]})
            self.assertEqual(len(result["sources"]), 2)
            self.assertEqual({call.args for call in fetch.call_args_list},
                             {("sh510300", True), ("sh510300", False)})
