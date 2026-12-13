# Mein Studienbuch

Eine eigene Lern- und Organisations-App fürs Studium: Semester → Module → Lessons mit Vorlesungs-PDF, Notizblock, To-dos und Links, dazu ein Karteikasten (Fach 1–5), eine Code-Sammlung mit Snippets pro Modul und ein reiner Uni-Kalender für Termine und Fristen.

- Läuft im Browser und lässt sich als App installieren (Laptop: Edge/Chrome „App installieren“, iPhone/iPad: Safari „Zum Home-Bildschirm“).
- Funktioniert offline, Daten liegen zuerst auf dem Gerät (IndexedDB).
- Optionaler Sync zwischen Geräten über ein eigenes, kostenloses Supabase-Konto (siehe `ANLEITUNG-SYNC.md`).

## Dateien
| Datei | Wofür |
|---|---|
| `index.html` | Grundgerüst der Seite |
| `style.css` | Aussehen |
| `app.js` | Die ganze Logik |
| `config.js` | Supabase-Adresse und öffentlicher Schlüssel für den Sync |
| `sw.js` | Offline-Speicher (Service Worker) |
| `supabase-setup.sql` | Einmal in Supabase ausführen |
| `vendor/` | Fremd-Bibliotheken: pdf.js (PDF-Anzeige), supabase-js (Sync), highlight.js (Code-Farben) |

## Neue Version veröffentlichen
Bei jeder Änderung `VERSION` in `app.js` und `v` in `version.json` gleich hochzählen. Die App merkt dann beim Öffnen, dass es ein Update gibt, und zeigt „Jetzt laden“.
