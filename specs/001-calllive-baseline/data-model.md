# Модель данных (концептуальная, не новый формат)

| Сущность | Источник / хранение | Связи и ограничения |
|---|---|---|
| Channel | AMI, snapshot | Uniqueid/Linkedid, endpoint, состояние, мост, доступные RTP/RTCP |
| Live group | collector.group_calls | Наблюдаемый медиа-мост или ожидающая группа; не тождественна записи Linkedid |
| Journal record | telemetry.Journal; live/ и archive/YYYY-MM-DD/ | Linkedid, дата и 24 hex хеша, ограниченные каналы/события/замеры, статус |
| Event | Нормализованные AMI события | Вид, наблюдаемое время, доступные поля канала; неизвестное не синтезировать |
| Sample | RTP/RTCP | Потери, джиттер, RTT, качество или null; разреживание сохраняет худшее |
| Catalog | archive/YYYY-MM-DD/catalog.jsonl | Краткая запись, курсор даты/байтовой позиции; дедупликация |
| Statistics | daily.json и данные Journal | День начала, часовые/дневные наблюдения, endpoint peaks |
| Settings | calllive_settings | Общие пороги; изменение только полным администратором |
| Snapshot | /run/freepbx-calllive/snapshot.json | Атомарная замена, 0640, максимум 4 МиБ в сборщике, 18 с свежесть |
| Persistent store | /var/lib/freepbx-calllive | active.json, live/, archive/; retention 30 дней, 512 МиБ default |

История не содержит аудио, секретов AMI и сырых SIP-заголовков. Один writer, ограниченное чтение PHP. Устаревание и пробелы обозначаются. Фактический JSON сверять с реализацией, не считать таблицу точной JSON Schema. Новое поле требует документации, теста и совместимости.
