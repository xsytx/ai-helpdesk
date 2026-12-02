"""The AI's knowledge from SDU's official rules (my.sdu.edu.kz -> Rules; the PDFs collected 2026-12-02).

Writes RULE_* rows (en/ru/kk) into data/raw/faq.csv; running it again replaces them. Each topic:
(id, source document, {language: (question, answer)}); answers <= 700 letters (the model sees no more),
facts only from the PDF text, each ending with its source document. VARIANTS add other common wordings
of a question (the model uses a row only when it asks the same thing).

After a change, from the repo root:
    python ai_ml/scripts/sdu_rules.py ai_ml/data/raw/faq.csv
    docker compose run --rm -v "<repo>/ai_ml/data:/app/data" ai_ml python -m kb.cli index
    docker compose up -d --build ai_ml
"""
import csv, io, sys

LEAVE = "SDU Academic Leave Rules (ДП-SDU-34)"
LEAVE_RU = "Правила предоставления академического отпуска СДУ (ДП-SDU-34)"
LEAVE_KK = "СДУ академиялық демалыс беру ережесі (ДП-SDU-34)"
TURN = "SDU Turnitin Policy (ДП-SDU-51)"
TURN_RU = "Политика Turnitin СДУ (ДП-SDU-51)"
TURN_KK = "СДУ Turnitin саясаты (ДП-SDU-51)"
MOOD = "SDU LMS Moodle Usage Policy (ДП-SDU-83)"
MOOD_RU = "Политика использования LMS Moodle СДУ (ДП-SDU-83)"
MOOD_KK = "СДУ LMS Moodle пайдалану саясаты (ДП-SDU-83)"
MOB = "SDU Academic Mobility Regulations (ДП-SDU-24)"
MOB_RU = "Положение об академической мобильности СДУ (ДП-SDU-24)"
MOB_KK = "СДУ академиялық ұтқырлық ережесі (ДП-SDU-24)"
DIS = "SDU Reasonable Adjustment Policy for students with disabilities and special learning needs (ДП-SDU-122)"
DIS_RU = "Политика разумных приспособлений СДУ для студентов с инвалидностью и особыми образовательными потребностями (ДП-SDU-122)"
DIS_KK = "СДУ мүмкіндігі шектеулі және ерекше білім беру қажеттіліктері бар студенттерге арналған саясаты (ДП-SDU-122)"
MIG = "SDU Migration Policy (ДП-SDU-43)"
MIG_RU = "Положение о миграционной политике СДУ (ДП-SDU-43)"
MIG_KK = "СДУ көші-қон саясаты туралы ереже (ДП-SDU-43)"
GRANT = "SDU Regulation on vacant educational grants (ДП-SDU-62)"
GRANT_RU = "Положение СДУ о вакантных образовательных грантах (ДП-SDU-62)"
GRANT_KK = "СДУ босаған білім беру гранттары туралы ереже (ДП-SDU-62)"
EDI = "SDU Equality, Diversity and Inclusivity Policy (ДП-SDU-101)"
EDI_RU = "Политика равенства, разнообразия и инклюзивности СДУ (ДП-SDU-101)"
EDI_KK = "СДУ теңдік, әртүрлілік және инклюзивтілік саясаты (ДП-SDU-101)"

T = [
("LEAVE_REASONS", LEAVE, {
 "en": ("When can I take academic leave?",
        "Academic leave is given for: an illness, by the conclusion of a medical advisory commission (VKK), for 12 months; tuberculosis, by the decision of a TB commission (TsVKK), for 12–36 months; a call-up for military service; the birth or adoption of a child under 3, for 12–36 months. Fee-paying students may also take an academic break of 6–36 months for other reasons. Source: " + LEAVE + "."),
 "ru": ("В каких случаях дают академический отпуск?",
        "Академический отпуск предоставляется: по болезни — по заключению врачебно-консультативной комиссии (ВКК), на 12 месяцев; при туберкулёзе — по решению ЦВКК, на 12–36 месяцев; по повестке о призыве на воинскую службу; в связи с рождением или усыновлением ребёнка до трёх лет — на 12–36 месяцев. Студенты на платной основе также могут взять академический перерыв на 6–36 месяцев. Источник: " + LEAVE_RU + "."),
 "kk": ("Академиялық демалыс қандай жағдайда беріледі?",
        "Академиялық демалыс мына жағдайларда беріледі: ауруға байланысты — дәрігерлік-консультациялық комиссияның (ДКК) қорытындысы бойынша, 12 айға; туберкулез кезінде — ОДКК шешімі бойынша, 12–36 айға; әскери қызметке шақыру қағазы бойынша; үш жасқа дейінгі баланың туылуына немесе асырап алынуына байланысты — 12–36 айға. Ақылы негізде оқитын студенттер 6–36 айға академиялық үзіліс те ала алады. Дереккөз: " + LEAVE_KK + "."),
}),
("LEAVE_APPLY", LEAVE, {
 "en": ("How do I apply for academic leave?",
        "Submit to the Student Service Center (SSC) an application addressed to the Rector (form in Appendix 1 of the rules), your ID and the documents for your reason (for example the medical commission's conclusion, the military call-up or the child's birth certificate). Medical certificates are first checked by the SDU medical point. The SSC compares copies with the originals and returns the originals. If approved, the SSC issues the leave order within 2 working days, with its start and end dates. Source: " + LEAVE + "."),
 "ru": ("Как оформить академический отпуск?",
        "Подайте в Центр обслуживания студентов (ЦОП/SSC) заявление на имя ректора (форма — Приложение 1 к правилам), удостоверение личности и документы по вашему основанию (заключение ВКК, повестка, свидетельство о рождении ребёнка и т.п.). Медицинские справки сначала проверяет медпункт СДУ. ЦОП сверяет копии с оригиналами и возвращает оригиналы. При положительном решении приказ об отпуске с датами начала и окончания издаётся в течение 2 рабочих дней. Источник: " + LEAVE_RU + "."),
 "kk": ("Академиялық демалысты қалай рәсімдеймін?",
        "Студенттерге қызмет көрсету орталығына (SSC) ректордың атына өтініш (ереженің 1-қосымшасындағы нысан), жеке куәлік және себебіңізді растайтын құжаттарды (ДКК қорытындысы, шақыру қағазы, баланың туу туралы куәлігі т.б.) тапсырыңыз. Медициналық анықтамаларды алдымен СДУ медпункті тексереді. SSC көшірмелерді түпнұсқамен салыстырып, түпнұсқаларды қайтарады. Оң шешім болса, демалыстың басталу және аяқталу күндері көрсетілген бұйрық 2 жұмыс күні ішінде шығады. Дереккөз: " + LEAVE_KK + "."),
}),
("LEAVE_RETURN", LEAVE, {
 "en": ("How do I come back from academic leave?",
        "Submit to the SSC an application to the Rector (form in Appendix 2) with the document for your case: a medical commission certificate that you can continue studying, your military ID, or the child's birth or adoption certificate. The return order is issued within 2 working days, and within 2 more working days the SSC and your faculty compare the curricula and approve your individual study plan. You continue from the academic period in which you took the leave. Source: " + LEAVE + "."),
 "ru": ("Как выйти из академического отпуска?",
        "Подайте в ЦОП заявление на имя ректора (форма — Приложение 2) с документом по вашему случаю: справка ВКК о том, что вы можете продолжить обучение, военный билет или свидетельство о рождении/усыновлении ребёнка. Приказ о выходе издаётся в течение 2 рабочих дней, и ещё за 2 рабочих дня ЦОП с факультетом определяют разницу в дисциплинах и утверждают индивидуальный учебный план. Обучение продолжается с того академического периода, в котором вы ушли в отпуск. Источник: " + LEAVE_RU + "."),
 "kk": ("Академиялық демалыстан қалай шығамын?",
        "SSC-ге ректордың атына өтініш (2-қосымшадағы нысан) және жағдайыңызға сай құжатты тапсырыңыз: оқуды жалғастыра алатыныңыз туралы ДКК анықтамасы, әскери билет немесе баланың туу/асырап алу туралы куәлігі. Демалыстан шығу туралы бұйрық 2 жұмыс күні ішінде шығады, тағы 2 жұмыс күнінде SSC пен факультет пәндер айырмасын анықтап, жеке оқу жоспарын бекітеді. Оқу демалысқа кеткен академиялық кезеңнен бастап жалғасады. Дереккөз: " + LEAVE_KK + "."),
}),
("LEAVE_BREAK", LEAVE, {
 "en": ("Can a fee-paying student take a break from studies?",
        "Yes. Students who study on a paid basis can take an academic break of 6 to 36 months. Submit to the SSC an application to the Rector stating the reason, with your ID; if approved, the order is issued within 2 working days. To return, apply again with your ID; you continue from the period agreed by the SSC and your faculty. Tuition payment during and after the break follows the tuition fee rules. Source: " + LEAVE + "."),
 "ru": ("Можно ли студенту-платнику взять академический перерыв?",
        "Да. Студенты, обучающиеся на платной основе, могут взять академический перерыв на 6–36 месяцев. Подайте в ЦОП заявление на имя ректора с указанием причины и удостоверение личности; при положительном решении приказ издаётся в течение 2 рабочих дней. Для выхода снова подаётся заявление с удостоверением; обучение продолжается с периода, согласованного ЦОП и факультетом. Оплата обучения — по правилам оплаты за обучение. Источник: " + LEAVE_RU + "."),
 "kk": ("Ақылы оқитын студент оқудан үзіліс ала ала ма?",
        "Иә. Ақылы негізде оқитын студенттер 6 айдан 36 айға дейін академиялық үзіліс ала алады. SSC-ге ректордың атына себебін көрсетіп өтініш пен жеке куәлік тапсырыңыз; оң шешім болса, бұйрық 2 жұмыс күні ішінде шығады. Қайта оралу үшін тағы өтініш беріледі; оқу SSC мен факультет келіскен кезеңнен жалғасады. Оқу ақысы оқу ақысын төлеу ережесіне сай төленеді. Дереккөз: " + LEAVE_KK + "."),
}),
("TURNITIN_SIMILARITY", TURN, {
 "en": ("What Turnitin similarity percentage is acceptable at SDU?",
        "Up to 10% similarity with other works is acceptable, with proper in-text and end-text citations, correct paraphrasing, and short common fragments. Not acceptable: quotes without quotation marks and citation, uncited text from books, papers or websites, similarity with another student's paper, and reusing your own earlier paper without the instructor's approval. Whether Turnitin is used in a course is up to the instructor. Source: " + TURN + "."),
 "ru": ("Какой процент совпадений в Turnitin допустим в СДУ?",
        "Допустимо до 10% совпадений с другими работами при правильном цитировании (в тексте и в списке литературы), корректном перефразировании и коротких общих фрагментах. Недопустимо: цитаты без кавычек и ссылки, текст из книг, статей или сайтов без ссылки, совпадение с работой другого студента и повторное использование своей прежней работы без разрешения преподавателя. Использовать ли Turnitin в курсе, решает преподаватель. Источник: " + TURN_RU + "."),
 "kk": ("СДУ-да Turnitin бойынша қанша пайыз сәйкестік рұқсат етіледі?",
        "Басқа жұмыстармен 10%-ға дейінгі сәйкестік рұқсат етіледі: дұрыс сілтеме (мәтін ішінде және әдебиеттер тізімінде), дұрыс перифраз және қысқа жалпы фрагменттер. Рұқсат етілмейді: тырнақшасыз және сілтемесіз дәйексөз, кітаптан, мақаладан не сайттан сілтемесіз алынған мәтін, басқа студенттің жұмысымен сәйкестік және оқытушының рұқсатынсыз өз бұрынғы жұмысыңызды қайта пайдалану. Курста Turnitin қолдануды оқытушы шешеді. Дереккөз: " + TURN_KK + "."),
}),
("TURNITIN_PENALTY", TURN, {
 "en": ("What happens if I am caught plagiarising or cheating?",
        "Academic misconduct (cheating, plagiarism or self-plagiarism, fabrication, complicity, collusion) is treated as a serious violation. The consequences listed in the policy, from the first to the most serious: the work is graded 0 with no resubmission; the work is graded AW (counts as F in the GPA); suspension for one year (two semesters), and a repeat leads to expulsion; expulsion without the right to be readmitted. A notification letter is sent each time. Source: " + TURN + "."),
 "ru": ("Что будет за плагиат или списывание?",
        "Нарушение академической честности (списывание, плагиат и самоплагиат, фальсификация, соучастие, сговор) считается серьёзным нарушением. Последствия по политике, от первого к самому строгому: работа оценивается в 0 без права пересдачи; работа оценивается AW (в GPA считается как F); отстранение от учёбы на один год (два семестра), повторный случай ведёт к отчислению; отчисление без права восстановления в СДУ. Каждый раз направляется уведомление. Источник: " + TURN_RU + "."),
 "kk": ("Плагиат немесе көшіріп жазғаны үшін не болады?",
        "Академиялық адалдықты бұзу (көшіріп жазу, плагиат және өзін-өзі плагиаттау, жалған дерек, сыбайластық, келісіп жасау) ауыр бұзушылық болып саналады. Саясаттағы салдарлар, біріншісінен ең ауырына дейін: жұмыс қайта тапсыру құқығынсыз 0 деп бағаланады; жұмыс AW деп бағаланады (GPA-да F ретінде есептеледі); бір жылға (екі семестр) оқудан шеттету, қайталанса оқудан шығару; СДУ-ға қайта қабылдау құқығынсыз оқудан шығару. Әр жолы хабарлама жіберіледі. Дереккөз: " + TURN_KK + "."),
}),
("GRADE_AW", TURN, {
 "en": ("What does the grade AW mean?",
        "AW (Academic Withdrawal) is given for breaking the academic or examination rules at SDU. It equals 0 points and is counted in the GPA as F (Fail). Source: " + TURN + "."),
 "ru": ("Что означает оценка AW?",
        "AW (Academic Withdrawal) ставится за нарушение академических правил или правил экзамена в СДУ. Она равна 0 баллов и в GPA учитывается как F (Fail). Источник: " + TURN_RU + "."),
 "kk": ("AW бағасы нені білдіреді?",
        "AW (Academic Withdrawal) СДУ-да академиялық ережелерді немесе емтихан ережелерін бұзғаны үшін қойылады. Ол 0 балға тең және GPA-да F (Fail) ретінде есептеледі. Дереккөз: " + TURN_KK + "."),
}),
("TURNITIN_DRAFT", TURN, {
 "en": ("I submitted my draft to Turnitin as the final version by mistake. What should I do?",
        "Send a notification letter to your course instructor. After the situation is confirmed, the instructor meets you to discuss the case. If a sanction is imposed, you have the right to send a written complaint to the Dean of your School to challenge it. Turnitin accepts DOC/DOCX, PDF, TXT, RTF, ODT, HTML, PPT and Google Docs, up to 100 MB and 800 pages. Source: " + TURN + "."),
 "ru": ("Я по ошибке отправил черновик в Turnitin как финальную работу. Что делать?",
        "Отправьте уведомительное письмо преподавателю курса. После подтверждения ситуации преподаватель назначает встречу, чтобы разобрать случай. Если назначено взыскание, вы вправе подать письменную жалобу декану своей школы, чтобы оспорить его. Turnitin принимает DOC/DOCX, PDF, TXT, RTF, ODT, HTML, PPT и Google Docs, до 100 МБ и 800 страниц. Источник: " + TURN_RU + "."),
 "kk": ("Turnitin-ге жобамды қателесіп соңғы нұсқа ретінде жіберіп қойдым. Не істеймін?",
        "Курс оқытушысына хабарлама хат жіберіңіз. Жағдай расталған соң оқытушы оны талқылау үшін кездесу белгілейді. Егер жаза тағайындалса, оған шағымдану үшін мектебіңіздің деканына жазбаша шағым беруге құқығыңыз бар. Turnitin DOC/DOCX, PDF, TXT, RTF, ODT, HTML, PPT және Google Docs файлдарын 100 МБ және 800 бетке дейін қабылдайды. Дереккөз: " + TURN_KK + "."),
}),
("MOODLE_LOGIN", MOOD, {
 "en": ("How do I log in to Moodle and reset my password?",
        "SDU Moodle is moodle.sdu.edu.kz, the only learning system for all courses. Log in with your own SDU account (name.surname or your student ID) and never let anyone else use it. New students get a Moodle account automatically. To change or reset the password, go to password.sdu.edu.kz. For other Moodle problems, leave a ticket at helpdesk.sdu.edu.kz (distance learning). Source: " + MOOD + "."),
 "ru": ("Как войти в Moodle и сбросить пароль?",
        "Moodle СДУ — moodle.sdu.edu.kz, единственная система обучения для всех курсов. Входите под своей учётной записью SDU (имя.фамилия или студенческий ID) и не давайте её другим. Новые студенты получают аккаунт автоматически. Сменить или восстановить пароль можно на password.sdu.edu.kz. С другими проблемами Moodle оставьте заявку на helpdesk.sdu.edu.kz (distance learning). Источник: " + MOOD_RU + "."),
 "kk": ("Moodle-ге қалай кіремін және құпиясөзді қалай қалпына келтіремін?",
        "СДУ Moodle — moodle.sdu.edu.kz, барлық курстарға арналған жалғыз оқу жүйесі. Өз SDU аккаунтыңызбен (аты.тегі немесе студенттік ID) кіріңіз және оны басқаларға бермеңіз. Жаңа студенттерге аккаунт автоматты түрде ашылады. Құпиясөзді өзгерту немесе қалпына келтіру — password.sdu.edu.kz. Moodle бойынша басқа мәселелерге helpdesk.sdu.edu.kz сайтында (distance learning) өтінім қалдырыңыз. Дереккөз: " + MOOD_KK + "."),
}),
("MOODLE_COURSES", MOOD, {
 "en": ("Why don't I see my course in Moodle yet?",
        "Moodle courses are created automatically from the SDU portal about 1–3 weeks before the semester, without students. Students are added automatically after the Add/Drop period closes. Before the semester the instructor uploads the approved syllabus, the grading policy and the first four weeks of materials. About two weeks after the semester ends, its courses are closed to students. Source: " + MOOD + "."),
 "ru": ("Почему я ещё не вижу свой курс в Moodle?",
        "Курсы в Moodle создаются автоматически из портала СДУ примерно за 1–3 недели до семестра, без студентов. Студенты добавляются автоматически после закрытия периода Add/Drop. До начала семестра преподаватель загружает утверждённый силлабус, политику оценивания и материалы первых четырёх недель. Примерно через две недели после окончания семестра курсы закрываются для студентов. Источник: " + MOOD_RU + "."),
 "kk": ("Неге Moodle-де курсымды әлі көрмей тұрмын?",
        "Moodle курстары СДУ порталынан семестр басталардан шамамен 1–3 апта бұрын студенттерсіз автоматты түрде ашылады. Студенттер Add/Drop кезеңі жабылғаннан кейін автоматты түрде қосылады. Семестр басталғанға дейін оқытушы бекітілген силлабусты, бағалау саясатын және алғашқы төрт аптаның материалдарын жүктейді. Семестр аяқталғаннан кейін шамамен екі аптадан соң курстар студенттер үшін жабылады. Дереккөз: " + MOOD_KK + "."),
}),
("MOODLE_FILES", MOOD, {
 "en": ("What is the maximum file size I can upload to Moodle?",
        "Students can upload files of up to 10 MB to Moodle (instructors up to 20 MB). Moodle is not general storage: large files such as videos should be shared as a link, for example from Google Drive. Source: " + MOOD + "."),
 "ru": ("Какой максимальный размер файла можно загрузить в Moodle?",
        "Студенты могут загружать в Moodle файлы до 10 МБ (преподаватели — до 20 МБ). Moodle — не хранилище: большие файлы, например видео, лучше отправлять ссылкой, например из Google Drive. Источник: " + MOOD_RU + "."),
 "kk": ("Moodle-ге ең көбі қандай көлемдегі файл жүктеуге болады?",
        "Студенттер Moodle-ге 10 МБ-қа дейінгі файл жүктей алады (оқытушылар — 20 МБ-қа дейін). Moodle — файл қоймасы емес: бейне сияқты үлкен файлдарды сілтеме арқылы, мысалы Google Drive-тан жіберген жөн. Дереккөз: " + MOOD_KK + "."),
}),
("MOBILITY_WHAT", MOB, {
 "en": ("What is academic mobility at SDU?",
        "Academic mobility means studying or doing research for a semester or an academic year at a partner university in Kazakhstan or abroad, without extending your study period. You take courses worth at least 20 ECTS, or join summer/winter schools or research practice. It is based on agreements with partner universities and run by the Office of International Relations (OIR) with your faculty. Funding can come from the state budget, the university, the host side (including grants) or your own money. Source: " + MOB + "."),
 "ru": ("Что такое академическая мобильность в СДУ?",
        "Академическая мобильность — это учёба или исследовательская работа в течение семестра или учебного года в вузе-партнёре в Казахстане или за рубежом без увеличения срока обучения. Нужно освоить дисциплины объёмом не менее 20 ECTS, либо участвовать в летней/зимней школе или исследовательской практике. Программа идёт по договорам с вузами-партнёрами, её ведёт Офис международных отношений (OIR) вместе с факультетом. Финансирование: госбюджет, средства университета, принимающей стороны (в том числе гранты) или личные средства. Источник: " + MOB_RU + "."),
 "kk": ("СДУ-дағы академиялық ұтқырлық дегеніміз не?",
        "Академиялық ұтқырлық — оқу мерзімін ұзартпай, бір семестр немесе оқу жылы бойы Қазақстандағы не шетелдегі серіктес университетте оқу немесе ғылыми жұмыс. Кемінде 20 ECTS көлеміндегі пәндерді игеру, не жазғы/қысқы мектепке немесе ғылыми практикаға қатысу қажет. Бағдарлама серіктес университеттермен келісім бойынша жүреді, оны факультетпен бірге Халықаралық қатынастар офисі (OIR) жүргізеді. Қаржыландыру: мемлекеттік бюджет, университет, қабылдаушы тарап (гранттарды қоса) немесе жеке қаражат. Дереккөз: " + MOB_KK + "."),
}),
("MOBILITY_REQUIREMENTS", MOB, {
 "en": ("What are the requirements to go on an exchange (academic mobility)?",
        "General criteria: 2nd or 3rd year of study during the mobility period, at least 18 years old, GPA 2.75 or higher, no criminal record, a foreign language at B2 or higher, and a recommendation letter from your advisor. You apply personally (reason, place, period, funding), attaching your original transcript and a language certificate (IELTS/TOEFL) or an SDU language test certificate. After the faculty/school council approves you, the Office of International Relations sends you to the partner university. Faculties may add their own criteria. Source: " + MOB + "."),
 "ru": ("Какие требования для участия в обмене (академической мобильности)?",
        "Общие критерии: 2–3 курс на период мобильности, возраст от 18 лет, GPA не ниже 2.75, отсутствие судимости, иностранный язык на уровне B2 и выше, рекомендательное письмо эдвайзера. Подаётся личное заявление (цель, место, срок, финансирование) с оригиналом транскрипта и сертификатом (IELTS/TOEFL) или справкой СДУ об уровне языка. После одобрения советом факультета/школы Офис международных отношений направляет вас в вуз-партнёр. Факультеты могут добавить свои требования. Источник: " + MOB_RU + "."),
 "kk": ("Алмасу бағдарламасына (академиялық ұтқырлық) қатысу талаптары қандай?",
        "Жалпы талаптар: ұтқырлық кезеңінде 2–3 курс, жасы 18-ден кем емес, GPA 2.75 немесе одан жоғары, сотталмаған болу, шет тілін B2 және одан жоғары деңгейде білу, эдвайзердің ұсыным хаты. Жеке өтініш (мақсаты, орны, мерзімі, қаржыландыру) транскрипттің түпнұсқасымен және сертификатпен (IELTS/TOEFL) немесе СДУ-дың тіл деңгейі туралы анықтамасымен беріледі. Факультет/мектеп кеңесі мақұлдаған соң Халықаралық қатынастар офисі сізді серіктес университетке жібереді. Факультеттер өз талаптарын қоса алады. Дереккөз: " + MOB_KK + "."),
}),
("MOBILITY_CREDITS", MOB, {
 "en": ("Will my credits from an exchange university be counted at SDU?",
        "Yes, recognising results from the partner university is mandatory. Your faculty recalculates the ECTS credits and grades by the grading scales of SDU and the partner university, without extra exams, and the SSC enters them into your transcript according to the academic calendar. The Office of International Relations passes your original transcript to the SSC. If you study on a state grant and your transcript arrives after the scholarship deadline, the scholarship can be restored from the next month after you submit it. Source: " + MOB + "."),
 "ru": ("Зачтут ли в СДУ кредиты из вуза по обмену?",
        "Да, признание результатов обучения в вузе-партнёре обязательно. Факультет пересчитывает кредиты ECTS и оценки по шкалам СДУ и вуза-партнёра без дополнительной проверки знаний, а ЦОП вносит их в транскрипт по академическому календарю. Оригинал транскрипта в ЦОП передаёт Офис международных отношений. Если вы учитесь на госгранте и транскрипт пришёл позже срока приказа о стипендии, стипендия может быть восстановлена со следующего месяца после его сдачи. Источник: " + MOB_RU + "."),
 "kk": ("Алмасу бойынша оқыған университеттегі кредиттерім СДУ-да есептеле ме?",
        "Иә, серіктес университеттегі оқу нәтижелерін тану міндетті. Факультет ECTS кредиттері мен бағаларды СДУ мен серіктес университеттің шкаласы бойынша қосымша тексерусіз қайта есептейді, ал SSC оларды академиялық күнтізбеге сай транскриптке енгізеді. Транскрипттің түпнұсқасын SSC-ге Халықаралық қатынастар офисі береді. Егер мемлекеттік грантпен оқысаңыз және транскрипт стипендия бұйрығының мерзімінен кеш келсе, стипендия ол тапсырылған соң келесі айдан бастап қалпына келтірілуі мүмкін. Дереккөз: " + MOB_KK + "."),
}),
("DISABILITY_SUPPORT", DIS, {
 "en": ("I have a disability or special learning needs. What support can I get at SDU?",
        "Contact the Educational and Methodical Centre (EMC): its Inclusive Education Specialist is the main contact. Your advisor is also a first point of contact and can come to the meetings with you. After an intake meeting and a needs assessment, the specialist prepares a Reasonable Adjustment Plan with you, for example extended exam time, accessible materials or assistive technology; you can comment on it before it goes to your instructors. Information is shared only on a need-to-know basis and with your consent. Source: " + DIS + "."),
 "ru": ("У меня инвалидность или особые образовательные потребности. Какую поддержку я могу получить в СДУ?",
        "Обратитесь в Учебно-методический центр (EMC): основной контакт — специалист по инклюзивному образованию. Эдвайзер тоже первое контактное лицо и может прийти с вами на встречу. После вводной встречи и оценки потребностей специалист вместе с вами составляет план разумных приспособлений, например дополнительное время на экзамене, доступные материалы или вспомогательные технологии; вы можете прокомментировать план до того, как его получат преподаватели. Информация раскрывается только по необходимости и с вашего согласия. Источник: " + DIS_RU + "."),
 "kk": ("Менің мүмкіндігім шектеулі немесе ерекше білім беру қажеттіліктерім бар. СДУ-да қандай қолдау ала аламын?",
        "Оқу-әдістемелік орталыққа (EMC) хабарласыңыз: негізгі байланыс — инклюзивті білім беру маманы. Эдвайзер де алғашқы байланыс тұлғасы және кездесуге сізбен бірге бара алады. Алғашқы кездесу мен қажеттіліктерді бағалаудан кейін маман сізбен бірге ақылға қонымды бейімдеу жоспарын жасайды, мысалы емтиханға қосымша уақыт, қолжетімді материалдар немесе көмекші технологиялар; жоспар оқытушыларға жіберілмей тұрып, оған пікір білдіре аласыз. Ақпарат тек қажет болғанда және сіздің келісіміңізбен беріледі. Дереккөз: " + DIS_KK + "."),
}),
("DISABILITY_APPEAL", DIS, {
 "en": ("Can I appeal if my reasonable adjustment request is refused?",
        "Yes. Send a written appeal to the Educational and Methodical Centre (EMC) explaining the grounds; an Appeal Review group with people independent of the first decision gives a written decision. If an adjustment cannot be provided, the university must send you a letter explaining why. Complaints about how adjustments are carried out also go to the EMC, and can be escalated to the Disciplinary Committee. Retaliation against students who appeal is prohibited. Source: " + DIS + "."),
 "ru": ("Можно ли обжаловать отказ в разумном приспособлении?",
        "Да. Подайте в Учебно-методический центр (EMC) письменную апелляцию с обоснованием; группа по рассмотрению апелляций, в которую входят лица, не участвовавшие в первом решении, даёт письменное решение. Если приспособление не может быть предоставлено, университет обязан направить вам письмо с объяснением причин. Жалобы на выполнение приспособлений тоже подаются в EMC и при необходимости передаются в Дисциплинарный комитет. Преследование студентов за апелляции запрещено. Источник: " + DIS_RU + "."),
 "kk": ("Бейімдеу туралы өтінішімнен бас тартса, шағымдана аламын ба?",
        "Иә. Оқу-әдістемелік орталыққа (EMC) негіздемесі бар жазбаша апелляция беріңіз; алғашқы шешімге қатыспаған адамдар кіретін апелляциялық топ жазбаша шешім шығарады. Бейімдеуді беру мүмкін болмаса, университет себебін түсіндіретін хат жіберуге міндетті. Бейімдеудің орындалуына қатысты шағымдар да EMC-ге беріледі, қажет болса Тәртіптік комитетке жіберіледі. Апелляция берген студенттерді қудалауға тыйым салынған. Дереккөз: " + DIS_KK + "."),
}),
("DISCRIMINATION", EDI, {
 "en": ("Where do I report discrimination or harassment at SDU?",
        "Students who feel they have been treated unfairly should report it to the Student Service Center (SSC), which will guide you on how to proceed. Complaints of direct or indirect discrimination, harassment or victimisation are investigated professionally and sensitively. Discrimination on grounds such as sex, race, religion or belief, socio-economic background or special educational needs leads to action; serious proven cases can mean suspension or expulsion, decided by the Disciplinary board. Source: " + EDI + "."),
 "ru": ("Куда сообщить о дискриминации или притеснении в СДУ?",
        "Студенты, которые считают, что с ними обошлись несправедливо, должны обратиться в Центр обслуживания студентов (SSC) — там подскажут, как действовать дальше. Жалобы на прямую или косвенную дискриминацию, притеснение или преследование рассматриваются профессионально и деликатно. Дискриминация по признакам пола, расы, религии или убеждений, социального положения, особых образовательных потребностей и др. влечёт меры; при доказанных серьёзных случаях Дисциплинарный совет может отстранить или отчислить виновного. Источник: " + EDI_RU + "."),
 "kk": ("СДУ-да кемсітушілік немесе қысым көрсету туралы қайда хабарлаймын?",
        "Өзіне әділетсіз қарады деп есептейтін студенттер Студенттерге қызмет көрсету орталығына (SSC) жүгінуі керек — әрі қарай не істеу керегін сонда айтады. Тікелей немесе жанама кемсітушілік, қысым немесе қудалау туралы шағымдар кәсіби әрі сезімталдықпен қаралады. Жынысы, нәсілі, діні немесе сенімі, әлеуметтік жағдайы, ерекше білім беру қажеттіліктері т.б. бойынша кемсітушілікке шара қолданылады; дәлелденген ауыр жағдайларда Тәртіптік кеңес кінәліні оқудан шеттетуі немесе шығаруы мүмкін. Дереккөз: " + EDI_KK + "."),
}),
("GRANT_VACANT", GRANT, {
 "en": ("How can a fee-paying student get a vacant state grant?",
        "Vacant educational grants are given to fee-paying students by competition, based on GPA after the session: the GPA must be at least 2.5, and with equal GPAs, students with only A/A- grades come first, then those with mixed grades. Apply with an application to the Rector, submitted to the SSC (SSC@sdu.edu.kz), between July 31 and August 4 or between January 19 and 24. The Academic Council reviews the applications, and the list of candidates goes to the Ministry, which issues the decision. Source: " + GRANT + "."),
 "ru": ("Как студенту-платнику получить вакантный образовательный грант?",
        "Вакантные гранты распределяются среди студентов-платников на конкурсной основе по GPA по итогам сессии: GPA должен быть не ниже 2.5, при равном GPA преимущество у тех, у кого только оценки A/A-, затем у студентов со смешанными оценками. Заявление на имя ректора подаётся в ЦОП (SSC@sdu.edu.kz) с 31 июля по 4 августа или с 19 по 24 января. Заявления рассматривает Учёный совет, список кандидатов направляется в Министерство, которое принимает решение. Источник: " + GRANT_RU + "."),
 "kk": ("Ақылы оқитын студент босаған мемлекеттік грантты қалай ала алады?",
        "Босаған білім беру гранттары ақылы оқитын студенттер арасында сессия қорытындысындағы GPA бойынша конкурс арқылы беріледі: GPA 2.5-тен кем болмауы керек, GPA бірдей болса, тек A/A- бағалары барларға, одан кейін аралас бағалары барларға басымдық беріледі. Ректордың атына өтініш БҚКО-ға (SSC@sdu.edu.kz) 31 шілде мен 4 тамыз аралығында немесе 19–24 қаңтар аралығында тапсырылады. Өтініштерді Ғылыми кеңес қарайды, үміткерлер тізімі Министрлікке жіберіледі, шешімді сол шығарады. Дереккөз: " + GRANT_KK + "."),
}),
("FOREIGN_REGISTRATION", MIG, {
 "en": ("I am a foreign student. What must I do after arriving in Kazakhstan?",
        "Within 1 working day after crossing the border (customs at Almaty airport or the border), come with your passport to the passport officer at the Office of International Relations, room E110. Your registration/notification with the migration service is done online within 2 working days, and you sign a statement that you know Kazakhstan's migration laws. Missing the deadline gives a warning; a repeat goes to the disciplinary council and can lead to expulsion. By law, overstaying can bring a fine of 15–20 MRP, arrest of up to 10 days and deportation. Source: " + MIG + "."),
 "ru": ("Я иностранный студент. Что нужно сделать после приезда в Казахстан?",
        "В течение 1 рабочего дня после пересечения границы (таможня в аэропорту Алматы или на границе) придите с паспортом к паспортисту в Офис международных отношений, кабинет Е110. Регистрация/уведомление в миграционной службе делается онлайн в течение 2 рабочих дней, и вы подписываете обязательство, что ознакомлены с миграционным законодательством РК. За нарушение сроков — предупреждение, при повторном — дисциплинарный совет и возможное отчисление. По закону за нарушение срока пребывания — штраф 15–20 МРП, арест до 10 суток и депортация. Источник: " + MIG_RU + "."),
 "kk": ("Мен шетелдік студентпін. Қазақстанға келгеннен кейін не істеуім керек?",
        "Шекарадан өткеннен кейін (Алматы әуежайындағы немесе шекарадағы кеден) 1 жұмыс күні ішінде паспортыңызбен Халықаралық қатынастар офисіндегі паспортистке, Е110 кабинетіне келіңіз. Көші-қон қызметінде тіркеу/хабарлама 2 жұмыс күні ішінде онлайн жасалады, және сіз ҚР көші-қон заңдарымен таныс екеніңіз туралы міндеттемеге қол қоясыз. Мерзімді бұзсаңыз — ескерту, қайталанса — тәртіптік кеңес және оқудан шығарылу мүмкін. Заң бойынша болу мерзімін бұзғаны үшін 15–20 АЕК айыппұл, 10 тәулікке дейін қамау және депортация қарастырылған. Дереккөз: " + MIG_KK + "."),
}),
("FOREIGN_VISA_INVITE", MIG, {
 "en": ("How does a foreign applicant get a student visa invitation to SDU?",
        "The invitation (visa category C9) is made only after a confirmation letter from the head of the department you are applying to or from the admissions committee; the Office of International Relations does not issue it on the applicant's direct request. Recommended timing: December–January for spring admission, June–July for fall. You need a passport scan, your home address, the city of the Kazakh embassy/consulate, and your faculty and year. The invitation is approved in about 5 working days; the visa is issued for a year and is valid from 14 days after the invitation was filed. Source: " + MIG + "."),
 "ru": ("Как иностранному абитуриенту получить приглашение на студенческую визу в СДУ?",
        "Приглашение (виза категории С9) оформляется только по письму-подтверждению от заведующего кафедрой выбранной специальности или от приёмной комиссии; по прямому запросу абитуриента Офис международных отношений его не оформляет. Рекомендуемые сроки: декабрь–январь для весеннего приёма, июнь–июль для осеннего. Нужны скан паспорта, адрес проживания в своей стране, город посольства/консульства РК, факультет и курс. Приглашение согласовывается примерно за 5 рабочих дней; виза выдаётся на год и действует через 14 дней после подачи приглашения. Источник: " + MIG_RU + "."),
 "kk": ("Шетелдік талапкер СДУ-ға студенттік визаға шақыруды қалай алады?",
        "Шақыру (С9 санатындағы виза) тек таңдаған мамандық кафедрасының меңгерушісінен немесе қабылдау комиссиясынан келген растау хаты бойынша рәсімделеді; талапкердің тікелей өтініші бойынша Халықаралық қатынастар офисі оны рәсімдемейді. Ұсынылатын мерзім: көктемгі қабылдауға желтоқсан–қаңтар, күзгіге маусым–шілде. Паспорт сканы, өз еліңіздегі мекенжай, ҚР елшілігі/консулдығы орналасқан қала, факультет пен курс қажет. Шақыру шамамен 5 жұмыс күнінде келісіледі; виза бір жылға беріледі және шақыру берілгеннен кейін 14 күннен соң күшіне енеді. Дереккөз: " + MIG_KK + "."),
}),
("FOREIGN_VISA_EXTEND", MIG, {
 "en": ("How do I extend my student visa at SDU?",
        "To extend a C9 student visa you need: your passport, 1 photo 3.5×4.5 cm, a visa form and a registration form (filled in at the Office of International Relations, room E110), a petition in two copies, and 30 MRP for the state fee. If you are moving to your 4th year, the student visa is extended until July of that academic year. Source: " + MIG + "."),
 "ru": ("Как продлить студенческую визу в СДУ?",
        "Для продления учебной визы С9 нужны: паспорт, 1 фото 3,5×4,5, визовая анкета и регистрационная форма (заполняются в Офисе международных отношений, кабинет Е110), ходатайство в двух экземплярах и 30 МРП на госпошлину. Если вы переходите на 4 курс, учебная виза продлевается до июля этого учебного года. Источник: " + MIG_RU + "."),
 "kk": ("СДУ-да студенттік визамды қалай ұзартамын?",
        "С9 оқу визасын ұзарту үшін: паспорт, 3,5×4,5 өлшемді 1 фото, визалық сауалнама мен тіркеу нысаны (Халықаралық қатынастар офисінде, Е110 кабинетінде толтырылады), екі данадағы өтінішхат және мемлекеттік бажға 30 АЕК қажет. 4-курсқа көшсеңіз, оқу визасы сол оқу жылының шілдесіне дейін ұзартылады. Дереккөз: " + MIG_KK + "."),
}),
("FOREIGN_IIN", MIG, {
 "en": ("How does a foreign student get an IIN in Kazakhstan?",
        "Get a certificate confirming that you study at SDU from the Student Service Center; have your passport translated and notarised by a notary; then at the tax department of Karasay district in Kaskelen, fill in the forms the staff give you and submit them at the right window. Source: " + MIG + "."),
 "ru": ("Как иностранному студенту получить ИИН в Казахстане?",
        "Возьмите в Центре обслуживания студентов СДУ справку, подтверждающую обучение; переведите и нотариально заверьте паспорт у нотариуса; затем в налоговом департаменте Карасайского района в Каскелене заполните выданные бланки и сдайте их в нужное окно. Источник: " + MIG_RU + "."),
 "kk": ("Шетелдік студент Қазақстанда ЖСН-ді қалай алады?",
        "СДУ-дың Студенттерге қызмет көрсету орталығынан оқитыныңызды растайтын анықтама алыңыз; паспортыңызды нотариуста аудартып, куәландырыңыз; содан кейін Қаскелеңдегі Қарасай ауданының салық департаментінде берілген бланкілерді толтырып, тиісті терезеге тапсырыңыз. Дереккөз: " + MIG_KK + "."),
}),
("FOREIGN_NOSTRIFICATION", MIG, {
 "en": ("What documents do I need for nostrification of my school certificate?",
        "You need: the original passport and its notarised translation, the original school certificate and its notarised translation, and payment of the state fee to the local budget (ask at the CON/public service centre how to pay). Submit the documents at the CON in Kaskelen; it gives you a receipt, which you must bring to the SDU Student Service Center the same day. Source: " + MIG + "."),
 "ru": ("Какие документы нужны для нострификации аттестата?",
        "Нужны: оригинал паспорта и его нотариально заверенный перевод, оригинал аттестата и его нотариально заверенный перевод, оплата госпошлины в местный бюджет (порядок оплаты уточните в ЦОНе). Документы сдаются в ЦОН города Каскелен; ЦОН выдаёт расписку, которую нужно в тот же день передать в Центр обслуживания студентов СДУ. Источник: " + MIG_RU + "."),
 "kk": ("Аттестатты нострификациялау үшін қандай құжаттар қажет?",
        "Қажет: паспорттың түпнұсқасы және оның нотариат куәландырған аудармасы, аттестаттың түпнұсқасы және оның нотариат куәландырған аудармасы, жергілікті бюджетке мемлекеттік баж төлемі (төлеу тәртібін ХҚКО-дан нақтылаңыз). Құжаттар Қаскелең қаласының ХҚКО-на тапсырылады; ХҚКО қолхат береді, оны сол күні СДУ-дың Студенттерге қызмет көрсету орталығына беру керек. Дереккөз: " + MIG_KK + "."),
}),
]

# Other common wordings of the same questions (the model uses a row only when it asks the same thing).
SICK = {
 "en": ("I am sick and need to pause my studies. What should I do?",
        "If an illness stops you from studying, you can take academic leave for 12 months by the conclusion of a medical advisory commission (VKK); for tuberculosis 12–36 months by a TB commission decision. Submit to the Student Service Center (SSC) an application to the Rector with your ID and the commission's conclusion; the SDU medical point checks medical certificates first. If approved, the leave order is issued within 2 working days. Source: " + LEAVE + "."),
 "ru": ("Я заболел и мне нужно прервать учёбу. Что делать?",
        "Если болезнь не позволяет учиться, можно оформить академический отпуск на 12 месяцев по заключению врачебно-консультативной комиссии (ВКК); при туберкулёзе — на 12–36 месяцев по решению ЦВКК. Подайте в ЦОП (SSC) заявление на имя ректора, удостоверение личности и заключение комиссии; медицинские справки сначала проверяет медпункт СДУ. При положительном решении приказ издаётся в течение 2 рабочих дней. Источник: " + LEAVE_RU + "."),
 "kk": ("Ауырып қалдым, оқуды уақытша тоқтатуым керек. Не істеймін?",
        "Ауру оқуға кедергі болса, дәрігерлік-консультациялық комиссияның (ДКК) қорытындысы бойынша 12 айға академиялық демалыс алуға болады; туберкулез кезінде — ОДКК шешімі бойынша 12–36 айға. SSC-ге ректордың атына өтініш, жеке куәлік және комиссия қорытындысын тапсырыңыз; медициналық анықтамаларды алдымен СДУ медпункті тексереді. Оң шешім болса, бұйрық 2 жұмыс күні ішінде шығады. Дереккөз: " + LEAVE_KK + "."),
}
VARIANTS = [
 ("LEAVE_SICK", LEAVE, SICK),
 ("FOREIGN_REGISTRATION_V2", MIG, {
  "en": ("I just arrived as an international student. Where do I register my passport?", None),
  "ru": ("Я иностранный студент и только приехал. Где зарегистрировать паспорт?", None),
  "kk": ("Шетелдік студент ретінде жаңа келдім. Паспортты қайда тіркеймін?", None),
 }),
 ("DISABILITY_EXAM_TIME", DIS, {
  "en": ("Can students with disabilities get extra time on exams?", None),
  "ru": ("Могут ли студентам с инвалидностью дать дополнительное время на экзамене?", None),
  "kk": ("Мүмкіндігі шектеулі студентке емтиханда қосымша уақыт беріле ме?", None),
 }),
 ("MOBILITY_GPA", MOB, {
  "en": ("What GPA do I need to study abroad on an exchange?", None),
  "ru": ("Какой GPA нужен, чтобы поехать учиться по обмену за границу?", None),
  "kk": ("Шетелге алмасу бағдарламасымен оқуға бару үшін қандай GPA керек?", None),
 }),
 ("GRANT_VACANT_V2", GRANT, {
  "en": ("How can I move from paid study to a state grant?", None),
  "ru": ("Как перейти с платного обучения на грант?", None),
  "kk": ("Ақылы оқудан грантқа қалай ауысуға болады?", None),
 }),
]
# A None answer reuses this topic's answer in the same language.
SAME_AS = {"FOREIGN_REGISTRATION_V2": "FOREIGN_REGISTRATION", "DISABILITY_EXAM_TIME": "DISABILITY_SUPPORT",
           "MOBILITY_GPA": "MOBILITY_REQUIREMENTS", "GRANT_VACANT_V2": "GRANT_VACANT"}
BY_KEY = {key: langs for key, _, langs in T}
for key, doc, langs in VARIANTS:
    T.append((key, doc, {lang: (q, a if a is not None else BY_KEY[SAME_AS[key]][lang][1]) for lang, (q, a) in langs.items()}))

HEADER = ["id", "language", "question", "answer", "status", "review_notes", "faq_id", "source_row", "source_item",
          "source_date", "category_original", "answer_language", "pairing_method", "answer_original",
          "verified_source", "verified_at", "duplicate_of"]
CATEGORY = "SDU rules/Правила SDU/SDU ережелері"


def rows():
    for key, doc, langs in T:
        for lang, (q, a) in langs.items():
            assert len(a) <= 700, (key, lang, len(a))
            yield {"id": f"RULE_{key}_{lang}", "language": lang, "question": q, "answer": a, "status": "verified",
                   "review_notes": "From the official SDU rules on my.sdu.edu.kz (Rules section), collected 2026-12-02",
                   "faq_id": "", "source_row": "", "source_item": "", "source_date": "2026-12-02",
                   "category_original": CATEGORY, "answer_language": lang, "pairing_method": "sdu_rules",
                   "answer_original": a, "verified_source": doc, "verified_at": "2026-12-02", "duplicate_of": ""}


if __name__ == "__main__":
    path = sys.argv[1]
    raw = open(path, encoding="utf-8-sig", newline="").read()
    nl = "\r\n" if "\r\n" in raw else "\n"
    lines = raw.split(nl)
    # Idempotent: drop rows from an earlier run (ids start with "RULE_" at the start of a line).
    kept = [l for l in lines if not l.startswith('"RULE_')]
    while kept and kept[-1] == "":
        kept.pop()
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=HEADER, quoting=csv.QUOTE_ALL, lineterminator=nl)
    for r in rows():
        w.writerow(r)
    bom = "﻿" if open(path, "rb").read(3) == b"\xef\xbb\xbf" else ""
    open(path, "w", encoding="utf-8", newline="").write(bom + nl.join(kept) + nl + buf.getvalue())
    print("rows", sum(1 for _ in rows()))
