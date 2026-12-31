import unittest
from kol_feed import snapshot, LIMIT


class FeedTest(unittest.TestCase):
    def test_merge_and_suppress(self):
        items = []
        for i, handle in enumerate(['toly', 'Toly']):
            items.append(f'''<item><link>https://solanacompass.com/news/story-{i}</link>
              <description>https://x.com/{handle}/status/2100000000000000001
              https://x.com/{handle}/status/1915079910357402015
              https://x.com/{handle}/status/2100000000000000002
              https://x.com/other/status/2100000000000000002</description></item>''')
        data = ('<rss><channel>'+''.join(items)+'</channel></rss>').encode()
        lead, = snapshot(data)['leads']
        self.assertEqual(lead['post'], 'https://x.com/toly/status/2100000000000000001')
        self.assertTrue(lead['reviewRequired'])
        self.assertEqual(len(lead['references']), 2)
        self.assertEqual(snapshot(data)['leads'], [lead])

    def test_invalid_response(self):
        for data in [b'<html/>', b'x'*(LIMIT+1), b'<rss><channel><item/></channel></rss>']:
            with self.assertRaises(ValueError):
                snapshot(data)
