import datetime as dt
import importlib.util
import json
from pathlib import Path
import tempfile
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


class RefreshPricingTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        (self.root/'tests').mkdir()
        self.review = self.root/'tests/reviewed.json'
        self.output = self.root/'kol-data.json'
        self.record = dict(id='2015928993430540444', mint=MINT, pool=POOL, market='BONK / SOL')
        self.review.write_text(json.dumps([self.record]))
        self.baseline = dict(price=1.0, source=pricing.dex_url(POOL, MINT, MINUTE))
        self.output.write_text(json.dumps([dict(self.record, anchor=MINUTE, points=[self.baseline,None,None,None])]))
        self.clock = dt.datetime.fromtimestamp(MINUTE+3660, dt.timezone.utc)

    def test_refresh_preserves_baseline_and_fetches_only_mature_missing_checkpoint(self):
        followup = dict(price=1.2, source=pricing.dex_url(POOL, MINT, MINUTE+3600))
        with patch.object(pricing, 'root', self.root), patch.object(pricing, 'dex_point', return_value=followup) as fetch:
            pricing.build(self.clock)
            fetch.assert_called_once_with(POOL, MINT, MINUTE+3600)
        self.assertEqual(json.loads(self.output.read_text())[0]['points'], [self.baseline,followup,None,None])

    def test_changed_pool_invalidates_carryover(self):
        updated = dict(self.record, pool=MINT)
        self.review.write_text(json.dumps([updated]))
        with patch.object(pricing, 'root', self.root), patch.object(pricing, 'dex_point', return_value=None) as fetch:
            pricing.build(self.clock)
            self.assertEqual(fetch.call_count, 2)
        self.assertEqual(json.loads(self.output.read_text())[0]['points'], [None]*4)

    def test_failed_refresh_keeps_existing_dataset(self):
        previous = self.output.read_bytes()
        with patch.object(pricing, 'root', self.root), patch.object(pricing, 'dex_point', side_effect=OSError):
            with self.assertRaises(OSError):
                pricing.build(self.clock)
        self.assertEqual(self.output.read_bytes(), previous)


if __name__ == '__main__':
    unittest.main()
