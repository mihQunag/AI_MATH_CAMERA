# AI Camera — Đấu Toán Bài Tây 2 Đội (1–9)

Phần mềm web sử dụng **OpenCV.js (đóng gói cục bộ trong `vendor/opencv.js`, khởi động nhanh không phụ thuộc CDN)** qua webcam cho phép **2 đội (Đội Đỏ ♥♦ vs Đội Đen ♠♣)** thi đấu giải toán cộng/trừ trên cùng một màn hình bằng cách giơ các lá bài Tây thật.

## Luật chơi & Tính năng chính
1. **Phân đội bằng màu lá bài:**
   - Khi bắt đầu trận đấu, 2 người chơi mỗi người giơ 1 lá bài có màu khác nhau (**Đỏ ♥/♦** hoặc **Đen ♠/♣**) trước camera để xác nhận đội của mình.
2. **Thi đấu 1 câu hỏi chung (Đáp án từ 1–9):**
   - Sử dụng các lá bài Tây từ **A (1)** đến **9**.
   - Hệ thống sinh phép tính cộng/trừ đơn giản có kết quả trong khoảng `1–9` (tùy chọn `Cộng & Trừ`, `Chỉ Cộng (+)`, `Chỉ Trừ (−)`).
   - Cả 2 đội cùng nhìn 1 câu hỏi chung và giơ lá bài có số đúng kèm màu đội mình: **đội nào giơ đúng trước (~0.5 giây ổn định) sẽ ghi +10 điểm và qua câu hỏi mới**, đội còn lại không có điểm.
   - Yêu cầu hạ lá bài xuống giữa các câu hỏi để đảm bảo công bằng.
3. **2 Chế độ thi đấu:**
   - **Theo lượt (10 câu):** Thi đấu 10 câu hỏi, kết thúc phân định đội thắng cuộc và tổng thời gian.
   - **Vô tận:** Thi đấu liên tục tính điểm cho từng đội.
4. **Hiệu ứng âm thanh & Khung nhận diện bài:** Có nút bật/tắt trực tiếp trên thanh trên cùng.

## Cách chạy
1. Mở terminal tại thư mục dự án và chạy:
   ```bash
   python -m http.server 8080
   ```
   *(Hoặc nhấn đúp vào file `start.bat` trên Windows)*
2. Mở trình duyệt Chrome/Edge truy cập `http://localhost:8080`.
3. Cấp quyền Camera và bấm **Bắt đầu trận đấu**.
