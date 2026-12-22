import requests
import base64
import orjson
from multiprocessing.dummy import Pool as ThreadPool
from datetime import datetime
from os import environ, getcwd
from pathlib import Path
from functools import partial
from tempfile import NamedTemporaryFile


def fulfill_req(ticker, is_json, session):
    override = environ.get("API_URL", "").strip()
    if not is_json and not override:
        raise ValueError("CSV downloads require API_URL; the default Cboe endpoint returns JSON")
    api_url = (
        override
        or f"https://cdn-api.cboe.com/api/global/delayed_quotes/options/{ticker.upper()}.json"
    ).strip()
    ticker = ticker.lower() if ticker[0] != "_" else ticker[1:].lower()
    d_format = "json" if is_json else "csv"
    output = Path(environ.get("GFLOWS_DATA_DIR") or Path(getcwd()) / "data")
    filename = output / d_format / f"{ticker}_quotedata.{d_format}"
    with session.get(api_url, timeout=25) as r:
        r.raise_for_status()
        if is_json:
            payload = r.json()
            if not payload.get("timestamp") or not payload.get("data", {}).get("options"):
                raise ValueError(f"Invalid options snapshot for {ticker}")
            content = orjson.dumps(payload)
        else:
            content = b"".join(base64.b64decode(line + b"=" * (-len(line) % 4), validate=True)
                               + b"\n" for line in r.iter_lines() if line)
            if not content:
                raise ValueError(f"Empty CSV snapshot for {ticker}")
    filename.parent.mkdir(parents=True, exist_ok=True)

    with NamedTemporaryFile(dir=filename.parent, delete=False) as file:
        temp = Path(file.name)
        try:
            file.write(content)
            file.close()
            temp.replace(filename)
        finally:
            temp.unlink(missing_ok=True)
    print(f"\nrequest done for {ticker} {d_format}")


def dwn_data(select, is_json):
    print(f"\ndownload start: {datetime.now()}\n")
    tickers_pool = (environ.get("TICKERS") or "^SPX,^NDX,^RUT").strip().split(",")
    if select:  # select tickers to download
        tickers_pool = [f"^{t}" if f"^{t}" in tickers_pool else t for t in select]
    tickers_format = [
        f"_{ticker[1:]}" if ticker[0] == "^" else ticker for ticker in tickers_pool
    ]
    with requests.Session() as session, ThreadPool() as pool:
        if not environ.get("API_URL", "").strip():
            session.headers.update({
                "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                "Accept": "application/json, text/plain, */*",
                "Referer": "https://www.cboe.com/",
                "Origin": "https://www.cboe.com",
            })
        else:
            session.headers["Accept"] = "application/json" if is_json else "text/csv"
        pool.map(partial(fulfill_req, is_json=is_json, session=session), tickers_format)
    print(f"\n\ndownload end: {datetime.now()}\n")


if __name__ == "__main__":
    dwn_data(select=None, is_json=True)
