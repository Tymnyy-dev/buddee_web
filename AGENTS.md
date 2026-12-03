# Правила работы над Buddee Web

Buddee Web — мобильное веб-приложение для водителей Buddee.

## TypeScript

- Пиши новый код на TypeScript. Для нового и изменяемого кода соблюдай [Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html).
- Сохраняй строгую проверку типов. Обрабатывай данные от API как `unknown` и проверяй их на границе интеграции.
- Используй именованные экспорты. В файлах маршрутов и layout используй экспорты, требуемые Next.js.

## Структура проекта

- Создавай файлы сразу в целевых папках. В корне размещай только инструкции агентам, конфигурацию, манифест и lock-файл.
- Храни маршруты и layout в `src/app`. Оформляй каждый функциональный раздел как отдельную папку в `src/features`.
- Размещай экран в `src/features/<раздел>/screens/<экран>`. Клади компоненты и стили, специфичные для экрана, в папку этого экрана.
- Переноси компоненты в `src/shared`, когда они используются в нескольких разделах. Документацию размещай в `docs`.

## Интеграция и проверка

- Сверяй запросы, ответы и ошибки с документацией и реализацией `buddee_backend`. Храни серверную конфигурацию и секреты в переменных окружения на сервере.
- Перед завершением запускай `corepack pnpm lint` и `corepack pnpm typecheck`. Для изменений маршрутов и конфигурации также запускай `corepack pnpm build`.
- Для изменений интерфейса проверяй затронутые экраны на ширине 320 и 390 px.

## Деплой на tymnyy

1. По запросу на деплой в https://tymnyy.tw1.ru/web подключись по SSH к `root@tymnyy.tw1.ru`. Публичный фронтенд — проект Compose `buddee_web_subpath` в `/opt/buddee/buddee_web`. Nginx направляет `/web` на `127.0.0.1:3001`. Обновляй этот проект. Сборку на порту 3000 и бэкенд обновляй только по соответствующему запросу.
2. Создай на сервере каталог через `mktemp -d /opt/buddee/buddee-web-deploy.XXXXXXXX`. Перенеси исходники нужной версии, Dockerfile, Compose, манифест, lock-файл и конфигурацию сборки. Для деплоя текущих правок переноси файлы из рабочего дерева. Исключи `.env*`, `.git`, `node_modules` и `.next`. Включи `public/voice/v1`. Если файлы голосовых моделей на сервере совпадают по SHA-256, скопируй их в staging с сервера.
3. В staging собери образ командой `docker build --build-arg NEXT_PUBLIC_BUDDEE_BASE_PATH=/web -t buddee-web-subpath:<метка> .`. Перед переключением сохрани текущий образ контейнера `buddee_web_subpath-frontend-1` под тегом `buddee_web_subpath-frontend:rollback-<метка>`. Сохрани копию исходников сервера, если будешь их обновлять.
4. Пометь новый образ как `buddee_web_subpath-frontend:latest`. Выполни в `/opt/buddee/buddee_web` команду `BUDDEE_FRONTEND_PORT=3001 NEXT_PUBLIC_BUDDEE_BASE_PATH=/web docker compose -p buddee_web_subpath up -d --no-build --no-deps --force-recreate frontend`.
5. После запуска проверь контейнер, ответ 200 на `https://tymnyy.tw1.ru/web` и `/web/voice/v1/piper_phonemize.wasm`, а также ответ 400 на POST пустого JSON в `/web/api/driver/assistant` и на POST без тела в `/web/api/driver/audio`. Проверь признак задачи в публичной сборке. При сбое верни тег `latest` на образ отката, повтори команду запуска из пункта 4 и проверь сайт снова.

## Примеры промптов

- «Добавь экран <название> в раздел <раздел>. Компоненты и стили размести рядом с экраном. Опиши критерии готовности и проверь экран на ширине 320 и 390 px».
- «Подключи <операцию> по фактическому контракту buddee_backend. Покажи состояния загрузки и ошибки. Проверь успешный ответ и сбой соединения».
- «Исправь <симптом> по шагам <воспроизведение>. Проверь исправленный сценарий и запусти линтер и проверку типов».


<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
