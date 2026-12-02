// Публичные значения: адрес проекта и публикуемый ключ. Доступ к данным ограничен правилами RLS в базе.
export const SUPABASE_URL = 'https://qrmvcqusfhdvlyltiofr.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_ae7ssxcf7WWpwoH5llb_Kw_GVeJqGlo';
export const AUDIO_BUCKET = 'reference-audio';
export const SUBMISSIONS_BUCKET = 'submissions';

// Методика (согласовано в документе этапа 1)
export const PASS_PERCENT = 85;          // общий порог теста
export const PER_GROUP_QUESTIONS = 4;    // вопросов на каждую новую букву/огласовку
export const PER_GROUP_MIN = 3;          // из них верных минимум
export const REVIEW_DAYS = [1, 3, 7, 14, 30]; // интервалы повторения по серии верных ответов

export const ERROR_TYPES = ['махрадж (место выхода звука)', 'огласовка', 'долгота', 'перепутана буква', 'другое'];

// Уровни с самостоятельной аттестацией: записи не отправляются преподавателю, ученик оценивает чтение сам.
export const SELF_CHECK_LEVELS = [2];
// После стольких неудач подряд следующая попытка экзамена или входного теста — через RETRY_HOURS часов.
export const RETRY_AFTER_FAILS = 2;
export const RETRY_HOURS = 24;
