# Debian (không dùng Alpine) vì cần trình duyệt Chromium cho chức năng tự đặt giá trên Yahoo.
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    SCREENSHOT_DIR=/app/data/screens

WORKDIR /app

COPY package.json package-lock.json ./
# Cài thư viện Node và Chromium đúng phiên bản playwright-core (kèm thư viện hệ thống và font tiếng Nhật).
RUN npm ci --omit=dev \
 && npx playwright-core install --with-deps chromium \
 && apt-get install -y --no-install-recommends fonts-noto-cjk \
 && npm cache clean --force \
 && rm -rf /var/lib/apt/lists/* /root/.npm

COPY src ./src
COPY public ./public
RUN mkdir -p /app/data/screens && chown -R node:node /app/data

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
