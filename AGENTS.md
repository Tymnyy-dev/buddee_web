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

## Примеры промптов

- «Добавь экран <название> в раздел <раздел>. Компоненты и стили размести рядом с экраном. Опиши критерии готовности и проверь экран на ширине 320 и 390 px».
- «Подключи <операцию> по фактическому контракту buddee_backend. Покажи состояния загрузки и ошибки. Проверь успешный ответ и сбой соединения».
- «Исправь <симптом> по шагам <воспроизведение>. Проверь исправленный сценарий и запусти линтер и проверку типов».


<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
