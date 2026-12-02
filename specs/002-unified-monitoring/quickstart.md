# Quickstart — как проверять реализацию
1. В реальном git checkout зафиксировать SHA, проверить git status, создать отдельную ветку 002-unified-monitoring. Не запускать реализацию из экспорта без .git.
2. Прочитать constitution, baseline spec, текущую spec/plan/tasks/contracts; сравнить module.xml и collector version.
3. Подготовить локальные безопасные fixtures без реальных номеров: fresh-empty, входящий/исходящий/внутренний, ring/hold/transfer, conference, low quality, null, stale, disconnected, partial, denied, history paging, zero/no observation.
4. Выполнить штатные команды в подходящей среде:
```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -v
php -l calllive/Calllive.class.php
php -l calllive/page.calllive.php
node --check calllive/assets/js/calllive.js
bash -n calllive/deploy/update-root.sh
```
На Windows: $env:PYTHONDONTWRITEBYTECODE='1'; python -m unittest discover -s tests -v. Не устанавливать новые зависимости на АТС ради тестов.
5. Browser harness: Chromium/Edge, Firefox если доступен; обе темы, 1280×720, 1440×900, 1920×1080, 4K, 390px, 200%, keyboard, reduced motion; скриншоты сравнить с утверждённым референсом. DevTools network: без CDN; максимум один in-flight на поток; профили 60 мин и p95.
6. Стенд FreePBX 15/Asterisk 16/PHP 7.4 + действующий сборщик 15.0.8: проверить роли, сессию/CSRF, реальные вызовы и архив, состояние AMI, права на данные, историю, обновление/rollback только после согласованного тестового комплекта. Не запускать root-установщик на рабочей АТС.
7. Записать команды, версии, SHA, результаты и доказательства в validation.md. Не отмечать выполненным отсутствующий тест.
