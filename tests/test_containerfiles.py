"""Image 大小：三個用 PyTorch 的引擎開頭要完全相同，podman 才會共用同一份；測試檔要在同一個 RUN 裡刪。"""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _steps(p):
    return [x for x in (ROOT / p).read_text().splitlines() if x.strip() and not x.startswith("#")]


def test_torch_layer_is_shared():
    a, b, c = (_steps(f"engines/{e}/Containerfile")[:3] for e in ("timesfm", "kronos", "finrl"))
    assert a == b == c and "torch==" in a[2]


def test_tests_removed_in_the_install_layer():
    s = (ROOT / "terminal/Containerfile").read_text()
    assert s.count("RUN pip install") == s.count("-prune -exec rm -rf {} +") == 2 and "RUN find" not in s
