import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('refresh_kol', Path(__file__).with_name('refresh-kol.py'))
pricing = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pricing)

MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
POOL = '11111111111111111111111111111111'
MINUTE = 1769469960


class DexPricingTest(unittest.TestCase):
    def quote(self, candles, mint=MINT):
        payload = {
            'meta': {'base': {'address': 'other'}, 'quote': {'address': mint}},
            'data': {'attributes': {'ohlcv_list': candles}},
        }
        with patch.object(pricing, 'get', return_value=json.dumps(payload)):
            return pricing.dex_point(POOL, MINT, MINUTE)

    def test_uses_exact_minute_for_reviewed_quote_token(self):
        quote = self.quote([[MINUTE, 0.001, 0.002, 0.001, 0.002, 100]])
        self.assertEqual(quote['price'], 0.001)
        self.assertIn('token=' + MINT, quote['source'])
        self.assertIn('before_timestamp=' + str(MINUTE + 59), quote['source'])

    def test_no_return_for_nearby_only_or_empty_minute(self):
        self.assertIsNone(self.quote([
            [MINUTE - 60, 1, 1, 1, 1, 100],
            [MINUTE, 1, 1, 1, 1, 0],
        ]))

    def test_rejects_pool_without_reviewed_mint(self):
        with self.assertRaisesRegex(ValueError, 'absent from pool'):
            self.quote([], 'unrelated')


if __name__ == '__main__':
    unittest.main()
