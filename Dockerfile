FROM php:8.3-cli

RUN apt-get update && apt-get install -y --no-install-recommends \
    git unzip curl libzip-dev \
    nodejs npm \
    python3 python3-pip python3-venv \
    ghostscript qpdf \
    tesseract-ocr tesseract-ocr-spa tesseract-ocr-eng \
    libreoffice-core-nogui libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui \
    fonts-liberation fonts-dejavu-core \
    && docker-php-ext-install zip \
    && rm -rf /var/lib/apt/lists/*

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

WORKDIR /var/www/html

COPY composer.json composer.lock* ./
RUN composer config audit.block-insecure false && composer install --no-dev --optimize-autoloader --no-interaction

COPY package.json package-lock.json* ./
RUN npm install

COPY scripts/requirements.txt scripts/requirements.txt
RUN python3 -m venv scripts/.venv && scripts/.venv/bin/pip install --no-cache-dir -r scripts/requirements.txt

COPY . .
RUN cp -n .env.example .env || true \
    && php artisan key:generate --force \
    && npm run build

EXPOSE 8000

CMD ["php", "-d", "upload_max_filesize=60M", "-d", "post_max_size=65M", "artisan", "serve", "--host=0.0.0.0", "--port=8000"]
