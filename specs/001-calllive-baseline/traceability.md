# Матрица требований и проверок

| Требования | Реализация | Проверки |
|---|---|---|
| FR-01/02 | collector.py; snapshot; JS refresh | T006, T011, T013 |
| FR-03 | extensionDetail/trunkDetail, JS entity | T010, T011 |
| FR-04/05/06 | telemetry.py, history/call, JS timeline/quality | T007, T011 |
| FR-07 | DailyStats, Journal, statistics | T008, T011 |
| FR-08/09 | thresholds/settings/diagnostics, JS updateProblems | T010, T013 |
| FR-10/12 | update-root.sh, dist, Journal | T007, T012 |
| FR-11 | canView/canManage/ajaxRequest/settings | T010, SEC001–SEC005 |
| NFR-01 | module.xml, release.json, Python source | T009, T012 |
| NFR-02 | service, ACL, API | T010, SEC006–SEC008 |
| NFR-03/06 | Journal, collector | T007, T013, SEC009 |
| NFR-04/05 | JS refresh, local assets, systemd | T011, T014 |
| NFR-07 | dist, manifest, root scripts | T012, REL001–REL010 |

Результаты и пробелы: validation.md. Присутствие реализации или старого отчёта не означает, что новый тест выполнен. Действующая база покрыта на уровне требований; точное полевое покрытие API и стендовые сценарии остаются открыты.
