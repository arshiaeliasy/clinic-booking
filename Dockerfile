FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    CLINIC_DB=/data/clinic.db \
    BACKUP_DIR=/data/backups \
    SMS_OUTBOX_PATH=/data/sms-outbox.log \
    UPLOAD_DIR=/data/uploads

WORKDIR /app

# این پروژه وابستگی npm ندارد؛ تمام فایل‌های اجرایی و فونت‌های محلی کپی می‌شوند.
COPY package.json ./
COPY server ./server
COPY public ./public

# Volume را روی /data سوار کنید؛ مسیرهای داده پیش‌فرض container به همین mount اشاره دارند.
# این مقادیر پیش‌فرض‌اند و با Variables قابل تغییرند. PORT ثابت نمی‌شود؛ رمز و تنظیمات حساس را جدا بدهید.
CMD ["node", "server/index.js"]
