FROM node:20-alpine
WORKDIR /app
# Fonte para o texto da máscara do criativo (SVG renderizado pelo sharp);
# sem ela o Alpine não tem fonte e o texto sai quebrado.
RUN apk add --no-cache font-dejavu
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund || npm install --omit=dev
COPY server ./server
COPY public ./public
COPY db ./db
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
CMD ["node", "server/index.js"]
