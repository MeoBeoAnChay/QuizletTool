# Quizlet Quick Answer (Chrome Extension)

Tiện ích Chrome (Manifest V3) giúp tra cứu nhanh bộ thẻ Quizlet và tự động chọn/điền đáp án trực tiếp trên trình duyệt mà không cần API key.

## Tính năng chính

- **Tự động quét bộ thẻ**: Mở trang chính của bộ thẻ trên Quizlet, extension tự động trích xuất danh sách `Term ↔ Definition` và lưu vào bộ nhớ cục bộ (`chrome.storage.local`).
- **Nhập thủ công (Export Quizlet)**: Hỗ trợ dán trực tiếp dữ liệu Export từ Quizlet (`Tab`, `-`, `:`, `;`) trong Popup.
- **Hỗ trợ đa chế độ Quizlet**:
  - **Trắc nghiệm (Learn / Test)**: Tự động khớp câu hỏi hai chiều (`Term → Definition` hoặc `Definition → Term`), highlight và click đáp án đúng.
  - **Tự luận / Điền từ (Learn / Test / Write / Spell)**: Tự động điền đáp án vào ô nhập (tương thích React input) và nhấn gửi.
  - **Đúng / Sai (Test)**: Kiểm tra cặp `Term ↔ Definition` và chọn `True` / `False`.
  - **Ghép thẻ (Match / Multiplayer Match)**: Tự động tìm tất cả các cặp đang hiển thị và click ghép lần lượt theo tốc độ tùy chỉnh.
  - **Quizlet Live (`quizlet.com/live` & `quizlet.live`)**: Tự động chọn đáp án trên màn hình của bạn; ở chế độ Team, nếu đáp án nằm ở màn hình đồng đội thì tool tự động bỏ qua để không làm mất streak.
  - **Blast**: Tự động nhận diện câu hỏi và bắn mục tiêu đang di chuyển khớp đáp án.
- **HUD nổi & Phím tắt tiện lợi**:
  - `Alt + Q`: Bật / Tắt chế độ Auto-Answer.
  - `Alt + A`: Trả lời ngay 1 câu hiện tại.
  - `Alt + S`: Quét và lưu lại bộ thẻ trên trang đang mở.

## Cách cài đặt trên Chrome / Edge

1. Mở trình duyệt và truy cập `chrome://extensions/` (hoặc `edge://extensions/`).
2. Bật **Developer mode** (Chế độ dành cho nhà phát triển) ở góc trên bên phải.
3. Nhấn **Load unpacked** (Tải tiện ích đã giải nén) và chọn thư mục `QuizletTool` (thư mục chứa file `manifest.json`).
4. Ghim icon **Quizlet Quick Answer** lên thanh công cụ để sử dụng Popup tra cứu & nhập thẻ nhanh.

## Cách sử dụng nhanh (2 bước)

1. Mở trang Quizlet (trang bộ thẻ hoặc trực tiếp trang **Learn / Test / Match / Write**).
2. Nhấn **`1. Quét thẻ & câu hỏi`** trên HUD góc dưới bên phải (hoặc trong Popup) để lưu toàn bộ thẻ và đếm số câu hỏi hiện có.
3. Chỉnh **Tốc độ (độ trễ ms)** theo ý muốn (có thể tick **Chỉ gợi ý** nếu chỉ muốn tô viền xanh mà không tự click).
4. Nhấn **`2. ▶ Bắt đầu`** (hoặc `Alt + Q`) để tool tự động chọn/điền đáp án. Khi làm hết câu hỏi hoặc khi bạn nhấn **`⏹ Kết thúc`**, tool sẽ tự động dừng lại.
