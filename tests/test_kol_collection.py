import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

COLLECTOR = Path(__file__).with_name('collect-kol.py')


class KolCollectionTest(unittest.TestCase):
    def test_public_api_posts_and_link_exports_share_a_review_queue(self):
        public, protected, unknown, repost, duplicate, withheld = [
            str(2100000000000000000 + n) for n in range(6)
        ]
        known = '2015928993430540444'
        page = {
            'data': [
                {'id': public, 'author_id': '1'},
                {'id': protected, 'author_id': '2', 'text': f'https://x.com/mert/status/{protected}'},
                {'id': unknown, 'author_id': '3'},
                {'id': repost, 'author_id': '1', 'referenced_tweets': [{'type': 'retweeted'}]},
                {'id': known, 'author_id': '1'},
                {'id': withheld, 'author_id': '1', 'withheld': {'country_codes': ['GB']}},
            ],
            'includes': {'users': [
                {'id': '1', 'username': 'AltcoinSherpa', 'protected': False},
                {'id': '2', 'username': 'mert', 'protected': True},
                {'id': '3', 'username': 'toly'},
            ]},
        }
        with tempfile.TemporaryDirectory() as folder:
            api = Path(folder)/'search.json'
            rss = Path(folder)/'feed.xml'
            api.write_text(json.dumps(page))
            rss.write_text(f'https://x.com/AltcoinSherpa/status/{public} https://twitter.com/mert/status/{duplicate}')
            result = subprocess.check_output([sys.executable, COLLECTOR, api, rss], text=True)
        self.assertEqual(json.loads(result), [
            {'source': 'search.json', 'post': f'https://x.com/AltcoinSherpa/status/{public}', 'reviewRequired': True},
            {'source': 'feed.xml', 'post': f'https://x.com/mert/status/{duplicate}', 'reviewRequired': True},
        ])


if __name__ == '__main__':
    unittest.main()
