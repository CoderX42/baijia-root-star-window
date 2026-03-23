from __future__ import annotations

import json
from pathlib import Path


def main() -> None:
    seed_path = Path(__file__).resolve().parents[1] / 'app' / 'data' / 'surnames_seed.json'
    records = json.loads(seed_path.read_text(encoding='utf-8'))

    simplified = [record['surname_simplified'] for record in records]
    unique_count = len(set(simplified))
    compound_count = sum(1 for record in records if record['is_compound'])
    multi_pronunciation = {record['surname_simplified']: record['pinyin'] for record in records if record['surname_simplified'] in {'乐', '单', '解'}}

    assert len(records) == 489, f'expected 489 records, got {len(records)}'
    assert unique_count == 489, f'expected 489 unique simplified surnames, got {unique_count}'
    assert compound_count == 78, f'expected 78 compound surnames, got {compound_count}'
    assert multi_pronunciation == {'乐': 'yue4', '单': 'shan4', '解': 'xie4'}, multi_pronunciation

    print('seed validation passed')
    print(f'total={len(records)} unique={unique_count} compound={compound_count}')


if __name__ == '__main__':
    main()
