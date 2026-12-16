"""Refresh bundled CSI snapshots. Build tool only, requires xlrd 2.x."""
import json
from datetime import date
from pathlib import Path
from urllib.request import urlopen

import xlrd

URL = "https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/file/autofile/closeweight/"
COUNTS = {"000300": 300, "000905": 500, "000852": 1000, "000016": 50, "000688": 50}


def read(code, raw):
    sheet = xlrd.open_workbook(file_contents=raw).sheet_by_index(0)
    rows = [[date.fromisoformat(day).isoformat(), idx, ticker, name, weight]
            for day, idx, _, _, ticker, name, _, _, _, weight in
            (sheet.row_values(i) for i in range(1, sheet.nrows))]
    if (len(rows) != COUNTS[code] or len({r[2] for r in rows}) != len(rows)
            or len({r[0] for r in rows}) != 1 or any(r[1] != code or r[4] < 0 for r in rows)
            or not 99.9 <= sum(r[4] for r in rows) <= 100.01):
        raise ValueError(code)
    return rows


if __name__ == "__main__":
    data = {}
    for code in COUNTS:
        with urlopen(URL + code + "closeweight.xls", timeout=30) as response:
            data[code] = read(code, response.read())
    Path(__file__).resolve().parents[1].joinpath("index_weights.json").write_text(
        json.dumps(data, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
