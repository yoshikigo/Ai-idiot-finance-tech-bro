"""「時機」測試的幫手程式：從 stdin 收一份股價和幾種打亂的順序，算出每一種的第一名，寫到 stdout。

用獨立的程式而不是執行緒：每個程式各用一顆核心，也不會卡住網頁。只收自己的主程式送來的資料，不連網路。
"""
import os

for _k in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):    # 每個幫手只用一顆核心，要在載入 numpy 以前設定
    os.environ[_k] = "1"

import pickle  # noqa: E402
import sys  # noqa: E402


def main():
    try:
        os.nice(10)                                                    # 讓網頁和其他服務先用 CPU
    except OSError:
        pass
    rule, base, orders, cb, cs = pickle.load(sys.stdin.buffer)  # noqa: S301 — 只有主程式會呼叫
    from ft_common import timing
    pickle.dump(timing.tops(rule, base, orders, cb, cs), sys.stdout.buffer)


if __name__ == "__main__":
    main()
