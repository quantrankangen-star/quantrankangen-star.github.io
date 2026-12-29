import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

GOC = Path(__file__).resolve().parents[2]
MKT = GOC / "marketing" / "mkt.py"


class Test(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.d = Path(t.name)
        self.env = {**os.environ, "MKT_DATA": str(self.d / "data")}

    def chay(self, *a, ok=True):
        r = subprocess.run([sys.executable, MKT, *map(str, a)], env=self.env, capture_output=True, encoding="utf-8")
        self.assertEqual(r.returncode == 0, ok, r.stdout + r.stderr)
        return r.stdout + r.stderr

    def file(self, **k):
        bai = dict(kenh="thu-cung", loai="meo-hay", nen_tang=["tiktok"], tieu_de="Tiêu đề", noi_dung="Nội dung",
                   media=[], nhac="khong-dung", lich_dang="2026-01-31T19:00") | k
        f = self.d / "bai.json"
        f.write_text(json.dumps(bai), encoding="utf-8")
        return f

    def duyet(self, tra_loi="duyet"):
        import pty  # chỉ có trên Linux và macOS
        cha, con = pty.openpty()
        p = subprocess.Popen([sys.executable, MKT, "duyet"], env=self.env, stdin=con, stdout=con, stderr=con)
        os.close(con)
        os.write(cha, (tra_loi + "\n").encode())
        out = b""
        try:
            while x := os.read(cha, 4096):
                out += x
        except OSError:
            pass
        os.close(cha)
        self.assertEqual(p.wait(), 0, out.decode())
        return out.decode()

    def dang(self, **k):
        i = self.chay("them", self.file(**k)).split()[-1]
        self.chay("nop", i)
        self.duyet()
        self.chay("xuat")
        self.chay("da-dang", i, "https://example.com/" + i)
        return i

    def test_agent_khong_tu_duyet_duoc(self):
        self.chay("them", self.file())
        self.chay("nop", 1)
        self.assertIn("chỉ dành cho người", self.chay("duyet", ok=False))
        self.assertIn("Đã chuyển 0 bài", self.chay("xuat"))
        self.chay("da-dang", 1, "https://example.com", ok=False)

    @unittest.skipIf(os.name == "nt", "cần pty")
    def test_duyet_roi_xuat_mot_lan(self):
        self.chay("them", self.file())
        self.chay("nop", 1)
        self.assertIn("Đã duyệt", self.duyet())
        self.assertIn("Đã chuyển 1 bài", self.chay("xuat"))
        self.assertIn("Đã chuyển 0 bài", self.chay("xuat"))
        ra = list((self.d / "data" / "hop-gui").iterdir())
        self.assertEqual(json.loads(ra[0].read_text(encoding="utf-8"))["noi_dung"], "Nội dung")
        self.assertEqual(len(ra), 1)
        self.chay("them", self.file(), "--id", 1, ok=False)

    @unittest.skipIf(os.name == "nt", "cần pty")
    def test_enter_khong_phai_la_duyet(self):
        self.chay("them", self.file())
        self.chay("nop", 1)
        self.duyet("")
        self.assertIn("cho-duyet", self.chay("trang-thai"))

    @unittest.skipIf(os.name == "nt", "cần pty")
    def test_doi_media_hoac_sua_bai_thi_mat_duyet(self):
        (self.d / "v.mp4").write_bytes(b"a")
        self.chay("them", self.file(media=["v.mp4"]))
        self.chay("nop", 1)
        self.duyet()
        (self.d / "v.mp4").write_bytes(b"b")
        self.assertIn("khác bản đã duyệt", self.chay("xuat"))
        self.assertFalse(list((self.d / "data" / "hop-gui").iterdir()))
        self.chay("nop", 1)
        self.duyet()
        self.chay("them", self.file(noi_dung="khác"), "--id", 1)
        self.assertIn("Đã chuyển 0 bài", self.chay("xuat"))

    @unittest.skipIf(os.name == "nt", "cần pty")
    def test_live_chi_dung_cau_da_duyet(self):
        def cau(tu, dap, duyet=True):
            i = self.chay("them", self.file(loai="cau-live", tra_loi_cho=tu, noi_dung=dap, lich_dang="")).split()[-1]
            self.chay("nop", i)
            if duyet:
                self.duyet()
        cau("giá áo khoác | ao khoac bao nhieu", "Áo khoác 299k")
        cau("giá áo len", "Áo len 199k")
        cau("ship bao lâu", "Giao 2-4 ngày")
        cau("điều kiện freeship", "Đơn từ 300k")
        cau("dùng làm gì", "Pha trà, nấu chè")
        cau("size 50kg", "Size M", duyet=False)

        def hoi(h):
            return self.chay("live", "thu-cung", "--hoi", h)
        self.assertIn("299k", hoi("Áo khoác bn vậy shop"))
        self.assertIn("199k", hoi("gia ao len the nao a"))
        self.assertIn("2-4 ngày", hoi("bao lâu thì ship tới Huế"))
        self.assertIn("300k", hoi("điều kiện freeship là gì"))
        self.assertIn("CHỌN", hoi("giá áo khoác với áo len"))
        self.assertIn("chưa có câu", hoi("size nào cho 50kg, gọi 0912 345 678"))
        self.assertIn("nhạy cảm", hoi("giá áo khoác mà bán hàng giả à"))
        self.assertIn("299k", hoi("bán hàng giá áo khoác sao"))
        for h in ("tiểu đường dùng làm gì", "tieu duong dung lam gi", "ăn kiêng dùng làm gì", "giam can dung lam gi",
                  "cho bé dùng làm gì", "em be dung lam gi", "bé 2 tuổi dùng làm gì"):
            with self.subTest(h):
                self.assertIn("nhạy cảm", hoi(h))
        for h in ("đường này dùng làm gì", "cho bên mình hỏi dùng làm gì", "giảm giá còn cân ký dùng làm gì"):
            with self.subTest(h):
                self.assertIn("Pha trà", hoi(h))
        chua = (self.d / "data" / "live-chua-co.txt").read_text(encoding="utf-8")
        self.assertIn("50kg", chua)
        self.assertNotIn("0912", chua)
        r = subprocess.run([sys.executable, MKT, "live", "thu-cung"], env=self.env, input="giá áo len\nship bao lâu\n",
                           capture_output=True, encoding="utf-8")
        self.assertEqual(r.stdout.count("TRẢ LỜI"), 2, r.stdout + r.stderr)
        self.assertIn("Đã chuyển 0 bài", self.chay("xuat"))
        self.assertNotIn("mkt.py xuat", self.chay("bao-cao"))
        self.chay("live", "thu-cung", "--ngay", 0, ok=False)
        self.chay("live", "kenh-khac", "--hoi", "ship bao lâu", ok=False)

    def test_nop_chan_loi(self):
        for k, chu in [(dict(nhac="chua-ro"), "bản quyền"), (dict(link_affiliate="https://x"), "cong_bo"), (dict(media=["mat.mp4"]), "media"),
                       (dict(nen_tang=["myspace"]), "nền tảng"), (dict(lich_dang="mai"), "lich_dang"), (dict(loai="tra-loi-binh-luan"), "tra_loi_cho")]:
            with self.subTest(chu):
                i = self.chay("them", self.file(**k)).split()[-1]
                self.assertIn(chu, self.chay("nop", i, ok=False))

    def test_cau_rui_ro_tao_mot_canh_bao(self):
        self.chay("them", self.file(noi_dung="Đảm bảo lãi mỗi ngày"))
        self.chay("nop", 1)
        self.assertEqual(self.chay("canh-bao").count("rủi ro"), 1)
        self.chay("canh-bao", "--xong", 1)
        self.assertEqual(self.chay("canh-bao"), "")

    @unittest.skipIf(os.name == "nt", "cần pty")
    def test_vong_lap(self):
        dong = ["bai_id,ngay,luot_xem,click,don,hoa_hong"]
        for loai, tien in (("meo-hay", 100000), ("danh-gia", 5000)):
            for n in range(3):
                i = self.dang(loai=loai)
                if n == 0 and loai == "danh-gia":
                    dong.append(f"{i},2026-01-01,9,9,9,99999999")  # số cũ phải bị số mới thay
                dong.append(f"{i},2026-01-02,1000,10,1,{tien}")
        dong.append(f"{self.dang(loai='thu-thach')},2026-01-02,1,1,1,999999")
        f = self.d / "s.csv"
        f.write_text("\n".join(dong), encoding="utf-8")
        self.assertIn("Chưa có số liệu", self.chay("vong-lap"))
        self.chay("so-lieu", f)
        ra = self.chay("vong-lap")
        self.assertIn("Làm thêm: **meo-hay**", ra)
        self.assertIn("giảm: **danh-gia**", ra)
        self.assertIn("đủ 3 bài: thu-thach", ra)
        self.assertIn("1.314.999 đ", self.chay("bao-cao"))

    @unittest.skipIf(os.name == "nt", "cần pty")
    def test_csv_loi_thi_khong_nhap_gi(self):
        self.dang()
        f = self.d / "s.csv"
        f.write_text("bai_id,ngay,luot_xem,click,don,hoa_hong\n1,2026-01-02,1,1,1,1\n1,2026-01-03,x,1,1,1\n")
        self.assertIn("Dòng 3", self.chay("so-lieu", f, ok=False))
        self.assertIn("Chưa có số liệu", self.chay("bao-cao"))

    def test_bang_thoat_html(self):
        self.chay("them", self.file(tieu_de="<script>alert(1)</script>"))
        self.chay("nop", 1)
        h = Path(self.chay("bang").strip()).read_text(encoding="utf-8")
        self.assertNotIn("<script>", h)
        self.assertIn("36 AI agent", h)

    def test_agent_khop_so_do(self):
        so_do = json.loads((GOC / "marketing" / "so-do.json").read_text(encoding="utf-8"))
        ids = [a["id"] for b in so_do["bo_phan"] for n in b["nhom"] for a in n["agent"]]
        self.assertEqual(len(set(ids)), 35)
        self.assertEqual({f.stem for f in (GOC / ".claude" / "agents").glob("*.md")}, set(ids))

    def test_skill_duoc_giao_co_trong_repo(self):
        so_do = json.loads((GOC / "marketing" / "so-do.json").read_text(encoding="utf-8"))
        ten = set(so_do["dieu_phoi"]["skill"]) | set(so_do["luat_skill"])
        for b in so_do["bo_phan"]:
            for n in b["nhom"]:
                for a in n["agent"]:
                    them = {s["ten"] for s in a.get("skill_them", [])}
                    ten |= them
                    md = (GOC / ".claude" / "agents" / f"{a['id']}.md").read_text(encoding="utf-8")
                    for t in them:
                        self.assertIn(f"- `{t}`: khi", md)
        for t in ten:
            self.assertTrue((GOC / ".claude" / "skills" / t / "SKILL.md").is_file(), t)


if __name__ == "__main__":
    unittest.main()
