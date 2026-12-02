<?php

if (!defined('FREEPBX_IS_AUTH')) {
    http_response_code(403);
    exit;
}
if (!\FreePBX::Calllive()->canView()) {
    echo '<div class="alert alert-warning">Для просмотра разрешите пользователю раздел «Монитор телефонии» в настройках доступа FreePBX.</div>';
    return;
}
?>
<div id="calllive" data-csrf="<?php echo htmlspecialchars(\FreePBX::Calllive()->csrfToken(), ENT_QUOTES, 'UTF-8'); ?>">
    <header class="cl-header">
        <div class="cl-overview">
            <div class="cl-heading">
                <span class="cl-brand-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M2 12h5l3-7 4 14 3-7h5"/></svg></span>
                <div><h1>CallLive</h1><p>Монитор телефонии</p></div>
            </div>
            <div class="cl-daily">
                <p id="cl-daily-date">За сутки по времени АТС</p>
                <dl>
                    <div><dt>Пик одновременных разговоров</dt><dd id="cl-daily-peak">—</dd></div>
                    <div><dt>Самый длинный разговор</dt><dd id="cl-daily-longest">—</dd></div>
                </dl>
            </div>
            <div class="cl-health">
                <span id="cl-status" class="cl-badge" data-tone="neutral" role="status">Подключение…</span>
                <span id="cl-updated" title="Время снимка по часам браузера"></span>
            </div>
            <div class="cl-header-controls">
                <label class="cl-search"><span class="cl-sr-only">Тема оформления</span>
                    <select id="cl-theme">
                        <option value="system">Тема системы</option>
                        <option value="light">Светлая тема</option>
                        <option value="dark">Тёмная тема</option>
                    </select>
                </label>
                <button id="cl-fullscreen" type="button" class="cl-detail-link" title="Полноэкранный режим" aria-label="Полноэкранный режим" aria-pressed="false" hidden>
                    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/></svg>
                </button>
            </div>
        </div>
        <nav class="cl-tabs" aria-label="Разделы монитора">
            <button type="button" data-cl-view="monitor" aria-controls="cl-view-monitor" aria-pressed="true">
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M2 12h4l3-7 5 14 3-7h5"/></svg>
                Сейчас
            </button>
            <button type="button" data-cl-view="history" aria-controls="cl-view-history" aria-pressed="false">
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/></svg>
                История
            </button>
            <button type="button" data-cl-view="statistics" aria-controls="cl-view-statistics" aria-pressed="false">
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 4v16h16M8 15v-4m4 4V8m4 7V5"/></svg>
                Статистика
            </button>
            <button type="button" data-cl-view="diagnostics" aria-controls="cl-view-diagnostics" aria-pressed="false">
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="5" y="4" width="14" height="16" rx="2"/><path d="m8 12 2.5 2.5L16 9"/></svg>
                Диагностика
            </button>
        </nav>
    </header>

    <p id="cl-notice" class="cl-notice" role="status" hidden></p>
    <p id="cl-display-notice" class="cl-view-note" role="status" hidden></p>
    <noscript><p class="cl-notice">Для обновления панели включите JavaScript.</p></noscript>

    <div id="cl-view-monitor">
    <dl class="cl-metrics">
        <div>
            <dt><span class="cl-metric-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M2 12h4l3-7 5 14 3-7h5"/></svg></span><span>Активные соединения</span></dt>
            <dd id="cl-count-connections">—</dd>
        </div>
        <div>
            <dt><span class="cl-metric-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M12 7v4M5 16v-5h14v5"/><rect x="9" y="2" width="6" height="5" rx="1"/><rect x="2" y="16" width="6" height="5" rx="1"/><rect x="16" y="16" width="6" height="5" rx="1"/></svg></span><span>Занятые транки</span></dt>
            <dd id="cl-count-trunks">—</dd>
        </div>
        <div>
            <dt><span class="cl-metric-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m1 3a5 5 0 0 1 4 5v1"/></svg></span><span>Активные номера</span></dt>
            <dd id="cl-count-extensions">—</dd>
        </div>
    </dl>

    <section class="cl-section" aria-labelledby="cl-calls-title">
        <div class="cl-section-title">
            <h2 id="cl-calls-title" tabindex="-1">Текущие вызовы</h2>
            <div class="cl-section-actions">
                <label class="cl-search"><span class="cl-sr-only">Фильтр вызовов</span>
                    <select id="cl-problem-filter"><option value="all">Все вызовы</option><option value="problems">Все проблемы</option>
                        <option value="quality">Низкое качество</option><option value="loss">Потери пакетов</option><option value="wait">Долгое ожидание</option>
                        <option value="ringing">Дозвон</option><option value="connected">Разговор</option>
                        <option value="held">Удержание</option><option value="conference">Групповые</option></select>
                </label>
                <div class="cl-switch" role="group" aria-label="Вид текущих вызовов">
                    <button id="cl-mode-table" type="button" class="cl-detail-link" aria-controls="cl-live-table" aria-pressed="true">Таблица</button>
                    <button id="cl-mode-map" type="button" class="cl-detail-link" aria-controls="cl-live-map" aria-pressed="false">Карта</button>
                </div>
            </div>
        </div>
        <p id="cl-alerts" class="cl-alerts" role="status" hidden></p>
        <div id="cl-live-table" class="cl-table-wrap" tabindex="0" role="region" aria-label="Таблица текущих вызовов">
            <table class="cl-table cl-calls-table">
                <thead><tr><th scope="col">Статус</th><th scope="col">Участники и каналы</th><th scope="col">Транки</th><th scope="col">Качество</th><th scope="col" class="cl-call-age">С начала вызова</th></tr></thead>
                <tbody id="cl-calls"><tr><td colspan="5">Ожидание данных…</td></tr></tbody>
            </table>
        </div>
        <div id="cl-live-map" hidden>
            <div class="cl-map-header">
                <p id="cl-map-status" class="cl-detail-note">Ожидание данных…</p>
                <div class="cl-section-actions" role="group" aria-label="Масштаб карты">
                    <button id="cl-map-out" type="button" class="cl-detail-link" aria-label="Уменьшить карту">−</button>
                    <output id="cl-map-scale">100%</output>
                    <button id="cl-map-in" type="button" class="cl-detail-link" aria-label="Увеличить карту">+</button>
                    <button id="cl-map-reset" type="button" class="cl-detail-link">Сбросить</button>
                </div>
            </div>
            <div id="cl-map-scroll" tabindex="0" role="region" aria-label="Логическая карта соединений">
                <svg id="cl-map-svg" role="group" aria-label="Транки, мосты Asterisk и каналы" hidden>
                    <text class="cl-map-label" x="24" y="28">Транки</text>
                    <text class="cl-map-label" x="365" y="28">Мосты и группы Asterisk</text>
                    <text class="cl-map-label" x="706" y="28">Внутренние номера и каналы</text>
                    <g id="cl-map-edges"></g><g id="cl-map-nodes"></g>
                </svg>
            </div>
            <div class="cl-map-legend">
                <span><i aria-hidden="true"></i> Канал в наблюдаемом мосту</span>
                <span><i class="cl-map-dashed" aria-hidden="true"></i> Канал в группе вызова</span>
                <span>Оценка на линии — качество канала, если есть замеры.</span>
            </div>
        </div>
    </section>

    <div class="cl-columns">
        <section class="cl-section" aria-labelledby="cl-trunks-title">
            <div class="cl-section-title">
                <h2 id="cl-trunks-title" tabindex="-1">Транки</h2>
            </div>
            <div class="cl-table-wrap">
                <table class="cl-table">
                    <thead><tr><th scope="col">Имя</th><th scope="col">Статус</th><th scope="col">Каналов</th></tr></thead>
                    <tbody id="cl-trunks"><tr><td colspan="3">Ожидание данных…</td></tr></tbody>
                </table>
            </div>
        </section>

        <section class="cl-section" aria-labelledby="cl-extensions-title">
            <div class="cl-section-title">
                <h2 id="cl-extensions-title" tabindex="-1">Внутренние номера</h2>
                <label class="cl-search"><span class="cl-sr-only">Найти номер или имя</span>
                    <input id="cl-search" type="search" placeholder="Номер или имя" autocomplete="off">
                </label>
            </div>
            <div class="cl-table-wrap">
                <table class="cl-table">
                    <thead><tr><th scope="col">Номер / имя</th><th scope="col">Состояние</th><th scope="col">Каналов</th></tr></thead>
                    <tbody id="cl-extensions"><tr><td colspan="3">Ожидание данных…</td></tr></tbody>
                </table>
            </div>
        </section>
    </div>
    <p class="cl-footnote">Статус «Снята трубка» появляется, когда АТС получает сигнал OffHook. IP-телефон может оставаться в статусе «Свободен» до передачи SIP-сигнала.</p>
    </div>
    <section id="cl-view-history" class="cl-section" hidden aria-labelledby="cl-history-title">
        <div class="cl-section-title"><h2 id="cl-history-title" tabindex="-1">История вызовов</h2></div>
        <form id="cl-history-form" class="cl-toolbar">
            <label>С <input id="cl-history-from" type="date" required></label>
            <label>По <input id="cl-history-to" type="date" required></label>
            <label>Номер или канал <input id="cl-history-search" type="search" maxlength="100" placeholder="201, +7…, PJSIP/carrier"></label>
            <label class="cl-checkbox"><input id="cl-history-problem" type="checkbox"> С низким качеством</label>
            <button class="cl-detail-link" type="submit">Найти</button>
        </form>
        <p id="cl-history-status" class="cl-view-note" role="status">Даты поиска по времени АТС, время событий по часам браузера.</p>
        <div class="cl-table-wrap"><table class="cl-table">
            <thead><tr><th>Начало / завершение</th><th>Участники / каналы</th><th>Разговор / весь вызов</th><th>Качество: последнее / худшее</th><th>Результат</th></tr></thead>
            <tbody id="cl-history"></tbody>
        </table></div>
        <button id="cl-history-more" type="button" class="cl-detail-link cl-more" hidden>Ещё вызовы</button>
    </section>

    <section id="cl-view-statistics" class="cl-section" hidden aria-labelledby="cl-statistics-title">
        <div class="cl-section-title"><h2 id="cl-statistics-title">Статистика нагрузки</h2></div>
        <form id="cl-statistics-form" class="cl-toolbar">
            <label>С <input id="cl-statistics-from" type="date" required></label>
            <label>По <input id="cl-statistics-to" type="date" required></label>
            <button class="cl-detail-link" type="submit">Показать</button>
        </form>
        <p id="cl-statistics-status" class="cl-view-note" role="status"></p>
        <dl id="cl-stat-metrics" class="cl-metrics cl-stat-metrics" hidden>
            <div><dt>Завершено вызовов</dt><dd id="cl-stat-completed">—</dd></div>
            <div><dt>С ответом</dt><dd id="cl-stat-answered">—</dd></div>
            <div><dt>Пик разговоров</dt><dd id="cl-stat-peak">—</dd></div>
            <div><dt>Самый длинный разговор</dt><dd id="cl-stat-longest">—</dd></div>
        </dl>
        <div class="cl-stat-charts">
            <div id="cl-load-chart" class="cl-stat-chart"></div>
            <div>
                <label class="cl-search cl-stat-day">День по времени АТС <select id="cl-stat-day" disabled></select></label>
                <div id="cl-hour-chart" class="cl-stat-chart"></div>
            </div>
        </div>
        <div class="cl-table-wrap"><table class="cl-table">
            <thead><tr><th>Дата</th><th>Завершено / с ответом</th><th>Пик разговоров</th><th>Самый длинный за сутки</th><th>Наблюдение</th></tr></thead>
            <tbody id="cl-statistics"></tbody>
        </table></div>
        <h3 class="cl-view-note">Максимум одновременно используемых каналов каждого транка</h3>
        <div class="cl-table-wrap"><table class="cl-table"><thead><tr><th>Транк</th><th>Пик каналов за период</th></tr></thead><tbody id="cl-trunk-peaks"></tbody></table></div>
        <p class="cl-view-note">Счётчики вызовов относятся к завершённым наблюдаемым вызовам по дню начала. Пики и часы показывают период работы сборщика; отсутствие наблюдения обозначается отдельно.</p>
    </section>

    <section id="cl-view-diagnostics" class="cl-section" hidden aria-labelledby="cl-diagnostics-title">
        <div class="cl-section-title"><h2 id="cl-diagnostics-title">Диагностика и обновление</h2>
            <button id="cl-diagnostics-refresh" type="button" class="cl-detail-link">Проверить</button></div>
        <p id="cl-diagnostics-status" class="cl-view-note" role="status"></p>
        <div id="cl-diagnostics-fields" class="cl-diagnostics-grid"></div>
        <div id="cl-update" class="cl-update" hidden>
            <h3>Упрощённое обновление</h3>
            <p>Загрузите новый архив CallLive в Module Admin, выполните Upgrade и Apply Config. Затем скопируйте команду ниже и выполните от root на АТС.</p>
            <label class="cl-sr-only" for="cl-update-command">Команда обновления сборщика</label>
            <textarea id="cl-update-command" rows="2" readonly spellcheck="false"></textarea>
            <button id="cl-copy-update" type="button" class="cl-detail-link">Копировать команду</button>
            <p class="cl-detail-note">Команда проверяет Python и AMI, сохраняет резервную копию, обновляет сборщик и проверяет свежий снимок. При ошибке возвращает предыдущие файлы. После обновления примените локальную подпись командой из релиза.</p>
            <p><a href="https://github.com/shayena84-byte/freepbx-calllive/releases/latest" target="_blank" rel="noopener noreferrer">Последний релиз CallLive</a></p>
            <h3>Пороги уведомлений</h3>
            <form id="cl-threshold-form" class="cl-toolbar">
                <label>Качество ниже, % <input id="cl-setting-quality" type="number" min="0" max="100" step="1" required></label>
                <label>Потери выше, % <input id="cl-setting-loss" type="number" min="0.1" max="100" step="0.1" required></label>
                <label>Ожидание дольше, с <input id="cl-setting-wait" type="number" min="5" max="3600" required></label>
                <label>Проблема держится, с <input id="cl-setting-sustain" type="number" min="0" max="300" required></label>
                <button type="submit" class="cl-detail-link">Сохранить</button>
            </form>
            <p id="cl-settings-status" class="cl-detail-note" role="status"></p>
        </div>
        <p class="cl-view-note">Уведомления отображаются в открытой панели. Пороги общие для пользователей; изменяет администратор с полными правами.</p>
    </section>

    <dialog id="cl-detail" class="cl-detail cl-call-dialog" aria-labelledby="cl-detail-title">
        <div class="cl-section-title">
            <h2 id="cl-detail-title">Технические детали разговора</h2>
            <form method="dialog">
                <button type="submit" class="cl-detail-close" autofocus>Закрыть</button>
            </form>
        </div>
        <div class="cl-detail-summary">
            <span id="cl-detail-state" role="status"></span>
            <span id="cl-detail-age" class="cl-time"></span>
            <span id="cl-detail-quality"></span>
        </div>
        <section id="cl-insights" class="cl-insights" hidden>
            <p id="cl-record-summary" class="cl-detail-note"></p>
            <div id="cl-record-review" class="cl-record-review" hidden>
                <section class="cl-route-panel" aria-labelledby="cl-timeline-title">
                    <h3 id="cl-timeline-title" tabindex="-1">Маршрут разговора</h3>
                    <p class="cl-detail-note">События Asterisk в порядке наблюдения.</p>
                    <ol id="cl-timeline" class="cl-timeline"></ol>
                </section>
                <section class="cl-quality-panel" aria-labelledby="cl-chart-title">
                    <h3 id="cl-chart-title" tabindex="-1">Графики качества</h3>
                    <div class="cl-chart-controls">
                        <label class="cl-search">Канал <select id="cl-chart-channel"><option value="">Худшие измерения всех каналов</option></select></label>
                        <button type="button" id="cl-clear-marker" class="cl-detail-link" hidden>Убрать отметку</button>
                    </div>
                    <p id="cl-chart-selection" class="cl-chart-selection" role="status" hidden></p>
                    <div id="cl-quality-charts" class="cl-chart-grid"></div>
                    <p id="cl-chart-note" class="cl-detail-note"></p>
                </section>
            </div>
            <details class="cl-quality-method">
                <summary>Как рассчитано качество</summary>
                <div id="cl-quality-explanation"></div>
            </details>
            <p id="cl-record-notice" class="cl-detail-note" role="status"></p>
        </section>
        <div id="cl-detail-legs" class="cl-detail-legs"></div>
    </dialog>

    <dialog id="cl-entity" class="cl-detail" aria-labelledby="cl-entity-title">
        <div class="cl-section-title">
            <h2 id="cl-entity-title">Сведения</h2>
            <form method="dialog">
                <button type="submit" class="cl-detail-close" autofocus>Закрыть</button>
            </form>
        </div>
        <div class="cl-detail-summary">
            <span id="cl-entity-live"></span>
            <span id="cl-entity-status" role="status"></span>
        </div>
        <div id="cl-entity-legs" class="cl-detail-legs"></div>
        <section id="cl-entity-calls" class="cl-entity-calls" aria-labelledby="cl-entity-calls-title" hidden>
            <h3 id="cl-entity-calls-title">Связанные текущие вызовы</h3>
            <ul id="cl-entity-call-list"></ul>
        </section>
    </dialog>


</div>
