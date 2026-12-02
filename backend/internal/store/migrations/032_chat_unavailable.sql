-- Answers saved while the AI was down (ai_ml's "temporarily unavailable"
-- text) were stored as basis 'none' = "the AI had no answer", so outages
-- showed up in the admin's "couldn't answer" lists. They are 'unavailable'
-- now (handlers.answerBasis); this moves the old ones. Safe to run again.
UPDATE chat_messages SET basis = 'unavailable'
WHERE role = 'assistant' AND basis = 'none' AND text IN (
    'Сервис ответов временно недоступен. Попробуйте позже.',
    'Жауап беру қызметі уақытша қолжетімсіз. Кейінірек қайталап көріңіз.',
    'The answer service is temporarily unavailable. Please try again later.'
);
