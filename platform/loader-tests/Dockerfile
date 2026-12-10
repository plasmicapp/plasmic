FROM mcr.microsoft.com/playwright:v1.64.1-noble

WORKDIR /app
RUN npm install -g pnpm@12.27.0
COPY . /app
RUN pnpm install --frozen-lockfile

CMD CI=true WAB_HOST=http://host.docker.internal:${BACKEND_PORT:-3003} pnpm test
