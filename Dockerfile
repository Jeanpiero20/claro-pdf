FROM php:8.3-apache

RUN apt-get update && apt-get install -y --no-install-recommends \
    git unzip curl libzip-dev \
    nodejs npm \
    python3 python3-pip python3-venv \
    ghostscript qpdf \
    tesseract-ocr tesseract-ocr-spa tesseract-ocr-eng \
    libreoffice-core-nogui libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui \
    fonts-liberation fonts-dejavu-core \
    && docker-php-ext-install zip \
    && a2enmod rewrite headers \
    && rm -rf /var/lib/apt/lists/*

# Point Apache DocumentRoot to Laravel public/ and enable .htaccess overrides
ENV APACHE_DOCUMENT_ROOT=/var/www/html/public
RUN sed -ri -e 's!/var/www/html!${APACHE_DOCUMENT_ROOT}!g' /etc/apache2/sites-available/*.conf \
    && sed -ri -e 's!/var/www/!${APACHE_DOCUMENT_ROOT}!g' /etc/apache2/apache2.conf /etc/apache2/conf-available/*.conf \
    && sed -ri -e 's/AllowOverride None/AllowOverride All/g' /etc/apache2/apache2.conf \
    && echo "ServerName localhost" >> /etc/apache2/apache2.conf \
    && sed -i 's/Listen 80/Listen 8000/' /etc/apache2/ports.conf \
    && sed -i 's/<VirtualHost \*:80>/<VirtualHost *:8000>/' /etc/apache2/sites-available/000-default.conf

# Configure production PHP limits for large PDF/OCR processing
RUN { \
      echo "upload_max_filesize = 64M"; \
      echo "post_max_size = 70M"; \
      echo "max_execution_time = 180"; \
      echo "memory_limit = 512M"; \
    } > /usr/local/etc/php/conf.d/claropdf.ini

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

WORKDIR /var/www/html

COPY composer.json composer.lock* ./
RUN composer config audit.block-insecure false && composer install --no-dev --optimize-autoloader --no-interaction

COPY package.json package-lock.json* ./
RUN npm install

COPY scripts/requirements.txt scripts/requirements.txt
RUN python3 -m venv scripts/.venv && scripts/.venv/bin/pip install --no-cache-dir -r scripts/requirements.txt

COPY . .
RUN chmod +x /var/www/html/docker-entrypoint.sh \
    && npm run build \
    && chown -R www-data:www-data storage bootstrap/cache

EXPOSE 8000

ENTRYPOINT ["/var/www/html/docker-entrypoint.sh"]
