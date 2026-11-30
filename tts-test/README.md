# Стенд сравнения озвучки

Отдельная страница `tts-test/`. Приложение её не использует, голос по умолчанию в приложении (Azure, таблица `synth_audio`) не меняется.

- `set.json` — набор фрагментов и параметры голосов (собирается `tools/build_tts_set.py`).
- Серверная функция `supabase/functions/tts-compare` создаёт MP3 и пишет параметры каждого файла в таблицу `tts_samples`.
- Оценки преподавателя — таблица `tts_reviews`.

Секреты (Supabase → Edge Functions → Secrets): `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`, `GOOGLE_TTS_API_KEY`, `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`.

Чтобы повторить генерацию, оставьте тот же `set.json` и нажмите «пересоздать все». Синтезатор может звучать чуть иначе от запуска к запуску, поэтому оценки привязаны к сохранённым MP3.
