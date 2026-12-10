# AI Camera — Đếm Ngón Tay Giải Toán (1–10)

Phần mềm web sử dụng AI nhận diện bàn tay qua webcam (**MediaPipe Hand Landmarker**) để giải các phép tính cộng/trừ đơn giản có đáp án từ **1 đến 10**.

## Tính năng chính
- **Nhận diện 1 hoặc 2 bàn tay theo thời gian thực:** Hỗ trợ biểu diễn linh hoạt các số từ `1` đến `10` (ví dụ `6` có thể là `5+1`, `4+2` hoặc `3+3`).
- **Phép tính cộng trừ đơn giản:** Đáp án luôn nằm trong khoảng `1–10`, có tùy chọn chỉ Cộng (`+`), chỉ Trừ (`-`), hoặc Kết hợp (`+` & `-`).
- **Chốt đáp án bằng giữ ổn định (~1.4 giây):** Giữ bất kỳ số ngón nào đủ thời gian sẽ chốt đáp án (đúng thì qua câu, sai thì báo sai & trừ điểm để thử lại).
- **Yêu cầu hạ tay giữa các câu:** Sau khi chốt đáp án, cần hạ tay về `0` ngón trước khi giơ đáp án mới để tránh nhận nhầm.
- **Hai chế độ chơi:**
  - **Luyện tập vô tận:** Chơi liên tục, tính điểm và chuỗi trả lời đúng.
  - **Thử thách theo lượt (10 câu):** Hoàn thành 10 câu hỏi, thống kê điểm số và thời gian hoàn thành.
- **Hiệu ứng âm thanh & Khung xương bàn tay:** Đều có nút bật/tắt trực tiếp trên giao diện.

## Cách chạy
1. Mở terminal tại thư mục dự án và chạy:
   ```bash
   python -m http.server 8080
   ```
   *(Hoặc nhấn đúp vào file `start.bat` trên Windows)*
2. Mở trình duyệt (Chrome hoặc Edge) truy cập `http://localhost:8080`.
3. Cấp quyền truy cập Camera khi trình duyệt hỏi và bấm **Bắt đầu chơi**.
