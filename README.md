# cswap Indicator

Tiện ích GNOME Shell hiển thị mức dùng (usage) của account [claude-swap](https://github.com/realiti4/claude-swap)
đang hoạt động ngay trên top bar, kèm menu đổi account bằng một cú click.

- Vòng tròn trên top bar = phần hạn mức còn lại của account hiện tại, xanh → vàng → đỏ.
- Vòng chuyển xám khi số liệu quá 10 phút không được cập nhật (đang là số cũ).
- Menu liệt kê mọi account `cswap` quản lý kèm thanh usage; click một dòng là `cswap switch`.
- Bật/tắt dịch vụ tự động đổi account (`cswap auto`) ngay trong menu.

Tiện ích **chỉ đọc file `cswap` đã ghi sẵn** (`~/.local/share/claude-swap/cache/usage.json`,
`sequence.json`), không tự gọi API, nên không sinh thêm request nào.

## Yêu cầu

- GNOME Shell 45–50
- [`claude-swap`](https://github.com/realiti4/claude-swap) đã cài và đã có ít nhất một account:
  ```bash
  uv tool install claude-swap
  cswap add
  ```

## Cài

```bash
git clone https://github.com/ngvanan05/cswap-indicator.git
cd cswap-indicator
./install.sh
```

Lần đầu trên Wayland, GNOME chưa thấy tiện ích mới cho tới khi **đăng xuất rồi đăng nhập lại**;
script sẽ nhắc. Sau đó:

```bash
gnome-extensions enable cswap-indicator@local
```

Gỡ: `./install.sh --uninstall`

## Tự động đổi account

`systemd/cswap-auto.service` chạy `cswap auto --threshold 85`: khi account hiện tại dùng quá 85%
hạn mức thì tự chuyển sang account kế tiếp. Mặc định **không bật**. Bật bằng menu của tiện ích,
hoặc:

```bash
systemctl --user enable --now cswap-auto.service
```

Không bật cũng không sao — khi đó tiện ích tự đọc lại file mỗi 5 phút.

## Sửa code

`extension.js` là loader, không bao giờ sửa. Toàn bộ code thật nằm trong `impl-<số>.js`,
tên ghi trong `build.json`. Lý do: GNOME Shell cache module JS theo URI, tắt/bật tiện ích vẫn
chạy code cũ, và `ReloadExtension` đã bị GNOME 50 bỏ. Đổi số file = đổi URI = GNOME buộc phải nạp lại.

Sửa xong chạy:

```bash
./newbuild.sh      # trong thư mục tiện ích đã cài
```

Script chép sang số kế tiếp, trỏ `build.json` sang tên mới, tắt/bật tiện ích, giữ lại 3 bản gần nhất.
Không cần đăng xuất.

## Giấy phép

MIT. `claude-swap` là dự án riêng của [realiti4](https://github.com/realiti4/claude-swap), cũng MIT.
