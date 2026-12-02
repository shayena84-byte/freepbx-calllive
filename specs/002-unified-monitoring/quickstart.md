# Quickstart — как проверять реализацию
1. Открыть ветку `002-unified-monitoring` в git checkout. Для отчёта записать результат `git rev-parse HEAD` и `git status --short`.
2. Прочитать constitution, baseline spec, текущую spec/plan/tasks/contracts; сравнить module.xml и collector version.
3. Подготовить локальные безопасные fixtures без реальных номеров: fresh-empty, входящий/исходящий/внутренний, ring/hold/transfer, conference, low quality, null, stale, disconnected, partial, denied, history paging, zero/no observation.
4. Выполнить штатные команды в подходящей среде:
```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -v
php -l calllive/Calllive.class.php
php -l calllive/page.calllive.php
php tests/test_access.php
node --check calllive/assets/js/calllive.js
bash -n calllive/deploy/update-root.sh
```
На Windows: $env:PYTHONDONTWRITEBYTECODE='1'; python -m unittest discover -s tests -v. Не устанавливать новые зависимости на АТС ради тестов.
5. Запустить `node --test tests/browser_calllive.test.cjs` в среде разработки с Node.js, Playwright, Chromium и PHP CLI. Переменные `CALLLIVE_PHP` и `CALLLIVE_CHROMIUM` позволяют указать пути к исполняемым файлам. Тест использует реальный PHP-шаблон и фикстуры AJAX. Для локальных снимков приложить `CALLLIVE_SCREEN_DIR` с путём за пределами репозитория.
6. Стенд FreePBX 15/Asterisk 16/PHP 7.4 + действующий сборщик 15.0.8: проверить роли, сессию/CSRF, реальные вызовы и архив, состояние AMI, права на данные, историю, обновление/rollback только после согласованного тестового комплекта. Не запускать root-установщик на рабочей АТС.
7. Записать команды, версии, SHA, результаты и доказательства в validation.md. Не отмечать выполненным отсутствующий тест.

## Проверка нагрузки в браузере

```sh
CALLLIVE_PERF_CYCLES=3600 CALLLIVE_PERF_INTERVAL=16 \
  node --test --test-name-pattern='bounded update' tests/browser_calllive.test.cjs
```

Это ускоренный прогон с ответами из фикстур для 100 групп и 500 номеров. Для проверки в реальном времени установите `CALLLIVE_PERF_INTERVAL=1000`. Тест выводит p95 от чтения JSON до следующей отрисовки и изменение размера JS-кучи после сборки мусора. Для приёмки повторите длительный прогон на указанной в спецификации конфигурации.
