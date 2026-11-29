FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg python3 python3-pip ca-certificates curl \
    && pip3 install --break-system-packages --no-cache-dir yt-dlp==2026.11.23 \
    && apt-get clean && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
ENV NODE_ENV=production
ENV YTDLP_BINARY=/usr/local/bin/yt-dlp
EXPOSE 3000
CMD ["npm", "start"]
