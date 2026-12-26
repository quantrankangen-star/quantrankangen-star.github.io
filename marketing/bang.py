"""Bảng điều khiển: một trang HTML tĩnh, dựng từ sơ đồ và kho bài."""
from datetime import datetime
from html import escape as e

CSS = """
:root{--nen:#15110e;--the:#211a15;--the2:#2b221b;--vien:#4a3525;--cam:#ff8a3d;--chu:#f6eee7;--mo:#b9a899;--xanh:#7fd1a0;color-scheme:dark}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--nen);color:var(--chu);font:15px/1.5 "Be Vietnam Pro","Segoe UI",system-ui,sans-serif}
main{max-width:1320px;margin:auto;padding:28px 20px 60px}h1,h2,h3,p,ul{margin:0}ul{list-style:none;padding:0}
.dau{display:flex;flex-wrap:wrap;gap:20px;justify-content:space-between;align-items:end;border:1px solid var(--cam);border-radius:14px;padding:20px 24px;background:var(--the)}
h1{font-size:30px;line-height:1.2}h2{font-size:19px;color:var(--cam)}h3{font-size:16px;margin-bottom:8px}.mo{color:var(--mo);font-size:13px}
.so{display:flex;flex-wrap:wrap;gap:24px}.so b{display:block;font-size:24px;line-height:1.2;font-variant-numeric:tabular-nums}
.doc{height:26px;width:2px;background:var(--cam);margin:auto}
.hang{display:grid;grid-template-columns:1fr 3fr;gap:16px}.bp{border:1px solid var(--vien);border-radius:14px;padding:16px;background:var(--the)}
.bp header{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:12px}.nhom{display:grid;grid-template-columns:repeat(auto-fit,minmax(215px,1fr));gap:12px}
.n{background:var(--the2);border-radius:10px;padding:14px}.n li{padding:7px 0 7px 18px;position:relative;border-top:1px solid var(--vien)}
.n li::before{content:"";position:absolute;left:1px;top:14px;width:9px;height:9px;border-radius:50%;background:var(--xanh)}.n li.can::before{background:none;border:2px solid var(--cam)}
.n small{display:block;color:var(--mo);font-size:12.5px;line-height:1.35}
.cong{border:2px solid var(--cam);border-radius:14px;padding:16px 20px;background:var(--the);display:grid;grid-template-columns:auto 1fr;gap:8px 28px}
.cong b.to{font-size:22px;color:var(--cam)}.lap{border:1px dashed var(--cam);border-radius:14px;padding:14px 20px;text-align:center}
.duoi{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:16px}.duoi .bp h2{margin-bottom:10px}.duoi li{padding:5px 0}
.chu{display:flex;flex-wrap:wrap;gap:6px 22px;margin:14px 2px}.chu span::before{content:"";display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:7px;background:var(--xanh)}.chu .can::before{background:none;border:2px solid var(--cam)}
@media(max-width:900px){.hang,.duoi,.cong{grid-template-columns:1fr}h1{font-size:25px}}
"""


def so(x):
    return f"{x:,.0f}".replace(",", ".")


def _bo_phan(bp):
    n = sum(len(x["agent"]) for x in bp["nhom"])
    nhom = ""
    for x in bp["nhom"]:
        li = "".join(f'<li class="{"can" if a["can_noi"] else ""}" title="{e(a["viec"])}">{e(a["ten"])}'
                     + (f'<small>Cần: {e(a["can_noi"])}</small>' if a["can_noi"] else "") + "</li>" for a in x["agent"])
        nhom += f'<div class="n"><h3>{e(x["ten"])}</h3><ul>{li}</ul></div>'
    return f'<section class="bp"><header><h2>{e(bp["ten"])}</h2><span class="mo">{n} agent</span></header><div class="nhom">{nhom}</div></section>'


def dung_bang(so_do, t, loai_cb, buoc_tiep):
    b1, b2, b3 = so_do["bo_phan"]
    ag = [a for b in so_do["bo_phan"] for x in b["nhom"] for a in x["agent"]]
    chay = sum(not a["can_noi"] for a in ag)
    cho = "".join(f"<li>Bài {i}: {e(b['tieu_de'] or b['noi_dung'][:80])} <span class=mo>{e(b['kenh'])}</span></li>" for i, b in t["cho"]) or "<li class=mo>Không có bài nào chờ duyệt</li>"
    cb = "".join(f"<li><b>{e(loai_cb[c['loai']])}</b>: {e(c['noi_dung'])}</li>" for c in t["canh_bao"]) or "<li class=mo>Không có cảnh báo</li>"
    x = t["tong"]
    kq = (f"<div class=so><div><b>{so(x['luot_xem'])}</b>lượt xem</div><div><b>{so(x['click'])}</b>click</div><div><b>{so(x['don'])}</b>đơn</div><div><b>{so(x['hoa_hong'])} đ</b>hoa hồng</div></div>"
          if t["kq"] else "<p class=mo>Chưa có số liệu</p>")
    d = t["dem"]
    dem = "".join(f"<div><b>{d.get(k, 0)}</b>{ten}</div>" for k, ten in (("nhap", "nháp"), ("cho-duyet", "chờ duyệt"), ("da-xuat", "chờ đăng"), ("da-dang", "đã đăng")))
    return f"""<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Đội marketing một người</title><style>{CSS}</style></head><body><main>
<section class="dau"><div><h1>Đội marketing một người</h1><p>1 người, {len(ag) + 1} AI agent. {e(so_do['dieu_phoi']['ten'])} điều phối.</p><p class="mo">Cập nhật {datetime.now():%H:%M %d/%m/%Y}</p></div><div class="so">{dem}</div></section>
<div class="chu mo"><span>{chay} agent làm được ngay</span><span class="can">{len(ag) - chay} agent cần nối thêm dịch vụ</span></div>
<div class="hang">{_bo_phan(b1)}{_bo_phan(b2)}</div><div class="doc"></div>
<section class="cong"><div><b class="to">Duyệt</b><p class="mo">Bạn chưa duyệt thì không bài nào được gửi đi</p></div><ul>{cho}</ul></section><div class="doc"></div>
{_bo_phan(b3)}<div class="doc"></div>
<section class="lap">Số liệu quay về Bộ phận 1 để định hướng nội dung tuần sau</section>
<div class="duoi"><section class="bp"><h2>Kết quả bài đăng 7 ngày</h2>{kq}<p style="margin-top:12px"><b>Bước tiếp theo:</b> {e(buoc_tiep(t))}</p></section>
<section class="bp"><h2>AI đang gọi bạn</h2><ul>{cb}</ul></section></div>
</main></body></html>"""
