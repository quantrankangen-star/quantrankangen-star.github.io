/* =========================================================
   CẤU HÌNH QUÁN + MENU — anh chỉ cần sửa file này.
   - Giá tính bằng VNĐ (số nguyên, không dấu chấm).
   - Ảnh: bỏ file ảnh vào thư mục goicuon/img/ rồi ghi tên vào "img".
     Để trống "img" thì app tự hiện hình minh hoạ.
   ========================================================= */
window.SHOP = {
  name: "Gỏi Cuốn Nhà Làm",
  slogan: "Cuốn tươi mỗi ngày · Rau sạch · Nước chấm gia truyền",
  hours: "9:00 – 21:00 hằng ngày",
  address: "123 Đường ABC, Phường X, Quận Y, TP.HCM",
  phone: "0900000000",            // số nhận đơn / gọi điện
  zalo: "0900000000",             // số Zalo nhận đơn
  messenger: "goicuonnhalam",     // tên người dùng fanpage: facebook.com/<tên này>
  shipFee: 15000,                 // phí giao hàng mặc định
  freeShipFrom: 200000,           // đơn từ mức này được miễn phí ship (0 = tắt)
  minOrder: 50000,                // đơn tối thiểu khi giao hàng
  // Chuyển khoản: mã ngân hàng theo VietQR (VCB, TCB, MB, ACB, BIDV, VBA, TPB...)
  bank: { code: "VCB", account: "0000000000", owner: "NGUYEN VAN A" }
};

window.CATEGORIES = [
  { id: "cuon",   name: "Gỏi cuốn",      icon: "🥢" },
  { id: "dacbiet",name: "Cuốn đặc biệt", icon: "⭐" },
  { id: "combo",  name: "Combo",         icon: "🎁" },
  { id: "kem",    name: "Đồ ăn kèm",     icon: "🍢" },
  { id: "cham",   name: "Nước chấm",     icon: "🥣" },
  { id: "uong",   name: "Đồ uống",       icon: "🧋" }
];

/* Lựa chọn dùng chung — gắn vào món qua "options" */
window.OPTION_GROUPS = {
  size: {
    title: "Khẩu phần", type: "one", required: true,
    choices: [
      { name: "Phần 5 cuốn", price: 0 },
      { name: "Phần 10 cuốn", price: "x2" }   // "x2" = gấp đôi giá gốc
    ]
  },
  sauce: {
    title: "Nước chấm đi kèm (miễn phí 1 loại)", type: "one", required: true,
    choices: [
      { name: "Tương đậu phộng", price: 0 },
      { name: "Nước mắm chua ngọt", price: 0 },
      { name: "Mắm nêm pha", price: 0 },
      { name: "Nước tương chay", price: 0 }
    ]
  },
  extra: {
    title: "Thêm", type: "many",
    choices: [
      { name: "Thêm rau sống", price: 5000 },
      { name: "Thêm bún", price: 5000 },
      { name: "Thêm 1 hũ nước chấm", price: 7000 },
      { name: "Thêm ớt tươi", price: 0 }
    ]
  },
  spicy: {
    title: "Độ cay", type: "one",
    choices: [
      { name: "Không cay", price: 0 },
      { name: "Cay vừa", price: 0 },
      { name: "Cay nhiều", price: 0 }
    ]
  },
  ice: {
    title: "Đá", type: "one",
    choices: [ { name: "Đá bình thường", price: 0 }, { name: "Ít đá", price: 0 }, { name: "Không đá", price: 0 } ]
  }
};

window.MENU = [
  /* ---------- GỎI CUỐN ---------- */
  { id: "tom-thit", cat: "cuon", name: "Gỏi cuốn tôm thịt", price: 45000, img: "",
    emoji: "🦐", tags: ["Bán chạy"],
    desc: "Món truyền thống: tôm sú luộc, thịt ba chỉ, bún tươi, rau sống cuốn bánh tráng mềm.",
    ingredients: "Tôm sú, thịt ba chỉ, bún, xà lách, húng quế, hẹ, bánh tráng",
    options: ["size", "sauce", "extra"] },
  { id: "bo-la-lot", cat: "cuon", name: "Gỏi cuốn bò lá lốt", price: 50000, img: "",
    emoji: "🥩", tags: [],
    desc: "Bò cuốn lá lốt nướng thơm, ăn cùng bún, dưa leo, rau thơm.",
    ingredients: "Thịt bò, lá lốt, bún, dưa leo, rau thơm, bánh tráng",
    options: ["size", "sauce", "extra"] },
  { id: "chay", cat: "cuon", name: "Gỏi cuốn chay", price: 35000, img: "",
    emoji: "🥬", tags: ["Chay"],
    desc: "Đậu hũ chiên, nấm, củ sắn, cà rốt — thanh nhẹ, ăn kèm tương chay.",
    ingredients: "Đậu hũ, nấm đông cô, củ sắn, cà rốt, bún, rau sống",
    options: ["size", "sauce", "extra"] },
  { id: "bi", cat: "cuon", name: "Bì cuốn", price: 40000, img: "",
    emoji: "🌯", tags: [],
    desc: "Bì heo trộn thính thơm lừng, cuốn cùng bún và rau.",
    ingredients: "Bì heo, thịt nạc, thính gạo, bún, rau sống",
    options: ["size", "sauce", "extra"] },

  /* ---------- ĐẶC BIỆT ---------- */
  { id: "ca-hoi", cat: "dacbiet", name: "Cuốn cá hồi xoài", price: 75000, img: "",
    emoji: "🐟", tags: ["Mới"],
    desc: "Cá hồi tươi, xoài keo, bơ, rau mầm — chấm sốt mè rang.",
    ingredients: "Cá hồi Na Uy, xoài, bơ, rau mầm, bánh tráng",
    options: ["size", "sauce", "extra"] },
  { id: "tom-nuong", cat: "dacbiet", name: "Cuốn tôm nướng sa tế", price: 65000, img: "",
    emoji: "🔥", tags: ["Cay"],
    desc: "Tôm nướng sa tế cay nhẹ, dưa leo, rau thơm.",
    ingredients: "Tôm, sa tế, dưa leo, bún, rau thơm",
    options: ["size", "sauce", "spicy", "extra"] },
  { id: "nem-nuong", cat: "dacbiet", name: "Nem nướng cuốn", price: 60000, img: "",
    emoji: "🍡", tags: ["Bán chạy"],
    desc: "Nem nướng Nha Trang, ram chiên giòn, xoài, chấm nước sốt đặc biệt.",
    ingredients: "Nem nướng, ram giòn, xoài, dưa leo, rau thơm",
    options: ["size", "sauce", "extra"] },

  /* ---------- COMBO ---------- */
  { id: "combo-2", cat: "combo", name: "Combo 2 người", price: 129000, img: "",
    emoji: "👫", tags: ["Tiết kiệm"],
    desc: "10 cuốn tôm thịt + 5 bò lá lốt + 2 nước chấm + 2 trà tắc.",
    ingredients: "Tiết kiệm ~20% so với gọi lẻ",
    options: ["sauce", "extra"] },
  { id: "combo-party", cat: "combo", name: "Combo tiệc 4–5 người", price: 299000, img: "",
    emoji: "🎉", tags: ["Tiết kiệm"],
    desc: "30 cuốn mix 3 loại + chả giò 10 cuốn + 3 hũ nước chấm + rau đầy đủ.",
    ingredients: "Phù hợp liên hoan, văn phòng",
    options: ["sauce", "extra"] },

  /* ---------- ĂN KÈM ---------- */
  { id: "cha-gio", cat: "kem", name: "Chả giò chiên (5 cuốn)", price: 35000, img: "",
    emoji: "🥟", tags: [], desc: "Chả giò thịt khoai môn, chiên giòn.", ingredients: "Thịt heo, khoai môn, miến, mộc nhĩ" },
  { id: "bo-bia", cat: "kem", name: "Bò bía (5 cuốn)", price: 30000, img: "",
    emoji: "🫔", tags: [], desc: "Lạp xưởng, trứng, củ sắn xào, rau thơm.", ingredients: "Lạp xưởng, trứng, củ sắn, tôm khô" },
  { id: "rau", cat: "kem", name: "Đĩa rau sống thêm", price: 10000, img: "",
    emoji: "🥗", tags: [], desc: "Xà lách, húng, tía tô, diếp cá.", ingredients: "Rau sạch Đà Lạt" },

  /* ---------- NƯỚC CHẤM ---------- */
  { id: "tuong", cat: "cham", name: "Tương đậu phộng (hũ)", price: 10000, img: "",
    emoji: "🥜", tags: ["Gia truyền"], desc: "Tương đen, đậu phộng rang, gan heo xay.", ingredients: "Hũ 100ml" },
  { id: "mam", cat: "cham", name: "Nước mắm chua ngọt (hũ)", price: 7000, img: "",
    emoji: "🌶️", tags: [], desc: "Mắm Phú Quốc, tỏi ớt, chanh.", ingredients: "Hũ 100ml" },
  { id: "mam-nem", cat: "cham", name: "Mắm nêm pha (hũ)", price: 10000, img: "",
    emoji: "🍍", tags: [], desc: "Mắm nêm pha dứa, sả, ớt.", ingredients: "Hũ 100ml" },

  /* ---------- ĐỒ UỐNG ---------- */
  { id: "tra-tac", cat: "uong", name: "Trà tắc", price: 15000, img: "",
    emoji: "🍋", tags: [], desc: "Trà xanh, tắc tươi, mật ong.", ingredients: "Ly 500ml", options: ["ice"] },
  { id: "sam", cat: "uong", name: "Nước sâm", price: 15000, img: "",
    emoji: "🌿", tags: [], desc: "Nấu từ la hán, rễ tranh, mía lau.", ingredients: "Chai 350ml", options: ["ice"] },
  { id: "dua", cat: "uong", name: "Nước dừa tươi", price: 25000, img: "",
    emoji: "🥥", tags: [], desc: "Dừa xiêm Bến Tre.", ingredients: "Nguyên trái" }
];
