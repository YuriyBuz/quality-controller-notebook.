// =========================================================================
//  Code.gs — точки входу і запис журналів
//  Проєкт: Журнали QC (Цифровий блокнот)
//
//  ЦЕЙ ФАЙЛ ОДНАКОВИЙ У ВСІХ ТРЬОХ ПРОЄКТАХ.
//  Що обслуговує конкретне розгортання — задано в Util.gs (SECTIONS).
//
//  Порядок наявних колонок у журналах НЕ ЗМІНЕНО: 10 000+ старих записів
//  і import_data.html читають їх за номером. Нові колонки (recordId,
//  emp_id) дописуються В КІНЕЦЬ і створюються самі при першому запису.
// =========================================================================
const FILE_VERSION_CODE = '3.7.2';   // версія цього файлу; /exec і selfTest() звіряють усі файли з CODE_VERSION
const ZONE_MAX_PHOTOS = 3;        // чек-лист: фото на одну зону санстану

// -------------------------------------------------------------------------
//  ТОЧКИ ВХОДУ
// -------------------------------------------------------------------------

/**
 * Відкрити /exec у браузері — і видно, яка версія РЕАЛЬНО розгорнута за
 * цією адресою. Саме так з'ясувалося, що чотири розділи півроку ходили
 * в старий код, хоча новий був написаний і розгорнутий поруч.
 */
function doGet() {
  return ContentService.createTextOutput(
    'QC Journals v' + CODE_VERSION + ' | ' + now_() + '\n' +
    'розділи: ' + SECTIONS.join(', ') + '\n' +
    'історія: ' + (SERVE_HISTORY ? 'так' : 'ні') + '\n' +
    filesLine_()
  );
}

function filesLine_() {
  const bad = filesCheck_();
  return bad.length ? '⚠️ НЕ ОНОВЛЕНО: ' + bad.join(', ') + ' — замініть ці файли і оновіть розгортання' : 'файли: ✓ усі ' + CODE_VERSION;
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      throw fail_('BAD_REQUEST',
        'Порожній запит: немає e.postData. Найчастіше — звернення не на ту адресу /exec.');
    }

    // e.postData.contents уже UTF-8. Трюк decodeURIComponent(escape(...)),
    // який був у старій версії, для кирилиці завжди кидав URIError.
    const data = JSON.parse(e.postData.contents);

    // Вхід — єдина дія, доступна без сесії
    if (data.action === 'login') {
      return json(loginWithPin_(data.pin, data.deviceId));
    }

    if (data.action === 'getCatalog') {
      requireSession_(data);
      return json(handleGetCatalog_(data));
    }

    // PDF специфікації — лише за сесією, лише з переліку аркуша (Catalog.gs)
    if (data.action === 'getSpec') {
      const session = requireSession_(data);
      return json(handleGetSpec_(data, session));
    }

    if (data.action === 'getData') {
      if (!SERVE_HISTORY) {
        throw fail_('WRONG_DEPLOYMENT',
          'Це розгортання не обслуговує історію. Перевірте адресу в import_data.html.');
      }
      requirePermission_(data, 'readHistory');
      return json(handleGetData_(data));
    }

    // Накладна: розпізнати фото (Invoice.gs) і звірити з нею запис перед відправкою
    if (data.action === 'recognizeInvoice') {
      const session = requirePermission_(data, 'writeJournal');
      return json(handleRecognizeInvoice_(data, session));
    }
    if (data.action === 'checkAgainstInvoice') {      // сторінка до 3.2
      requireSession_(data);
      return json(handleCheckAgainstInvoice_(data));
    }
    if (data.action === 'matchInvoiceLines') {
      requireSession_(data);
      return json(handleMatchInvoiceLines_(data));
    }
    if (data.action === 'checkPosition') {
      const session = requirePermission_(data, 'writeJournal');
      return json(handleCheckPosition_(data, session));
    }
    // Умовне приймання (3.4.0): що чекає документа, і закрити умову, коли його надали
    if (data.action === 'listPending') {
      requireSession_(data);
      return json(handleListPending_(data));
    }
    if (data.action === 'fulfillCondition') {
      const session = requirePermission_(data, 'writeJournal');
      return json(handleFulfillCondition_(data, session));
    }
    // Зміна статусу записаного приймання (3.7.1): повернення після приймання / умовно
    if (data.action === 'listChangeable') {
      requirePermission_(data, 'writeJournal');
      return json(handleListChangeable_(data));
    }
    if (data.action === 'changeStatus') {
      const session = requirePermission_(data, 'writeJournal');
      return json(handleChangeStatus_(data, session));
    }
    // Незавершені приймання (3.5.0): спільні для всіх контролерів, на сервері
    if (data.action === 'listDrafts') {
      requireSession_(data);
      return json(handleListDrafts_(data));
    }
    if (data.action === 'getDraft') {
      requireSession_(data);
      return json(handleGetDraft_(data));
    }
    if (data.action === 'saveDraft') {
      const session = requirePermission_(data, 'writeJournal');
      return json(handleSaveDraft_(data, session));
    }
    if (data.action === 'deleteDraft') {
      const session = requirePermission_(data, 'writeJournal');
      return json(handleDeleteDraft_(data, session));
    }
    // Чек-лист (3.6.3): чи здано сьогодні «Початок» і «Кінець» — ярлики на стартовій сторінці
    if (data.action === 'checklistStatus') {
      requireSession_(data);
      return json(handleChecklistStatus_(data));
    }
    // Склад (3.6.0): лист «📦 Партії на склад» і сторінка «Приймання» зі станом кожного приймання
    if (data.action === 'notifyWarehouse') {
      const session = requirePermission_(data, 'writeJournal');
      return json(handleNotifyWarehouse_(data, session));
    }
    if (data.action === 'listReceiving') {
      requirePermission_(data, 'viewReceiving');
      return json(handleListReceiving_(data));
    }

    return json(writeJournal_(data));

  } catch (error) {
    // Протермінована сесія — не збій, а звичайний перебіг зміни.
    // Якщо класти її поруч із помилками, справжні збої тонуть у шумі.
    const code = (error && error.code) || 'ERROR';
    logEvent_(code === 'AUTH' || code === 'FORBIDDEN' ? 'access' : 'error', 'doPost.failed', {
      details: ((error && error.stack) || String(error)) + ' | запит: ' +
               trimText_(redactRequest_(e && e.postData ? e.postData.contents : '(немає)'), 300)
    });
    return json({
      result: 'error',
      code: code,
      error: (error && error.message) || String(error)
    });
  }
}

// =========================================================================
//  ОПИС ЖУРНАЛІВ
//
//  headers — наявні колонки, один в один як у таблиці. Потрібні лише щоб
//  створити аркуш, якщо його раптом немає; у наявних аркушах не чіпаються.
//  row()   — значення для цих колонок у тому самому порядку.
//  extra   — додаткові колонки ПІСЛЯ recordId та emp_id.
// =========================================================================

/** Перше непорожнє з кількох можливих імен поля. */
function pick_(data, names) {
  for (let i = 0; i < names.length; i++) {
    const value = data[names[i]];
    if (value !== undefined && value !== null && String(value).trim() !== '') return value;
  }
  return '';
}

function journals_() {
  return {

    incoming: {
      sheet: 'Вхідний контроль',
      folder: FOLDERS.INCOMING,
      filePrefix: 'Incoming',
      fileName: function (d) { return d.product; },
      subject: function (d) { return 'QC Вхідний: ' + d.product; },
      headers: ['Дата запису', 'Час', 'Контролер', 'Постачальник', '№ Документа', 'Товар',
                'Категорія', 'Партія', 'Кількість', 'Вироблено', 'Придатний до', 'Транспорт',
                'Пакування', 'Маркування', 'Документи', 'Органолептика', 'Коментар', 'Фото'],
      row: function (d, who, photos) {
        return [now_(), d.time, who, d.supplier, d.docNum, d.product, d.category, d.batch,
                d.quantity, d.prodDate, d.expDate, d.checkTransport, d.checkPackage,
                d.checkMarking, d.checkDocs, d.checkOrganoleptic, d.comment, photos];
      },
      // Нові дані — лише праворуч від recordId/emp_id, за назвами колонок (U–AG):
      //   «Фото накладної», «Фото документа якості», «Фото маркування» — посилання через «; »
      //   «Фото контрольних точок» — «Транспорт: посилання» для решти точок
      //   «ID накладної» — з аркуша «Накладні ШІ»
      //   «Перевірка з накладною» — ✅ (рядок N) / ⚠️ розбіжності / ⏳ не виконана
      //   «Звірка документів ШІ», «Партія виробника (ШІ)», «Дата виробництва (ШІ)», «Придатний до (ШІ)»
      //   «ID приймання» — спільний для всіх позицій однієї накладної
      //   «Правки контролера» — «поле: ШІ «було» → «стало»»
      //   «Лист» — ✅ надіслано / ⏳ після звірки ШІ (один лист на приймання)
      //   «Рішення» — ✅ Прийнято / ⚠️ Прийнято умовно / ❌ Повернення (3.4.0)
      //   «Умова», «Термін умови», «Умову закрито» — що чекаємо після умовного приймання і коли/ким закрито
      //   «Залишок терміну» — частка терміну придатності, що лишилась на день приймання
      //   «Склад повідомлено» — коли і хто натиснув «📦 Партії на склад» (3.6.0)
      //   «Партія виробника» — з маркування чи документа, як підтвердив контролер (3.7.0);
      //   «Партія» (H) з 3.7.0 — внутрішній номер для всіх категорій: 4 цифри, щороку з 0000
      // A–T не чіпаються. Запис робить writeIncoming_ (Incoming.gs): рядок на позицію.
      extra: ['Фото накладної', 'Фото документа якості', 'Фото маркування', 'Фото контрольних точок', 'ID накладної',
              'Перевірка з накладною', 'Звірка документів ШІ', 'Партія виробника (ШІ)', 'Дата виробництва (ШІ)', 'Придатний до (ШІ)',
              'ID приймання', 'Правки контролера', 'Лист', 'Рішення', 'Умова', 'Термін умови', 'Умову закрито', 'Залишок терміну', 'Інші документи',
              'Склад повідомлено',        // 3.6.0: коли і хто надіслав складу лист «📦 Партії на склад»
              'Партія виробника',         // 3.7.0: партія виробника для простежуваності (підтверджена контролером)
              'Зміна статусу', 'Фото зміни статусу']   // 3.7.1: повернення після приймання / умовно — хто, коли, з чого на що, чому
    },

    checklist: {
      sheet: 'Чек-лист',
      folder: FOLDERS.CHECKLIST,
      filePrefix: 'Checklist',
      fileName: function (d) { return d.stage; },
      subject: function (d) { return 'QC Чек-лист: ' + d.stage; },
      headers: ['Дата запису', 'Контролер', 'Етап', 'Виконано', 'Всього', 'Текст звіту', 'Фото'],
      row: function (d, who, photos) {
        return [now_(), who, d.stage, d.done, d.total, d.report, photos];
      },
      // Нові дані — лише в нових колонках праворуч від recordId/emp_id, у такому порядку:
      //   «Фото журналу ВК-1»  — посилання на знімок журналу («Початок»)
      //   «Санстан: зони»      — назви двох зон дня, «Слюсарня; Палетайзер» («Кінець»; до 3.7.2 — коди)
      //   «Санстан: оцінки»    — «3; 2» у тому ж порядку
      //   «Санстан: фото»      — знімки зон, до 3 на зону (3.4.2): «Слюсарня: url1, url2; Палетайзер: url3»
      //   «Температура котлів» — «ВК-11: 22; ВК-3: 26!; ВК-4: -» («!» — вище норми, «-» — порожній)
      //   «Фото вагів»         — посилання на знімки вагів №1–5 з гирькою через «; » («Початок»)
      // Знімки лягають у ту саму теку Drive, що й блок «Фото»; колонка «Фото» — за ним.
      //   «№ варок у котлах»   — «ВК-11: 12345; ВК-3: 12346» — номер варки (5 цифр) для котлів з температурою
      extra: ['Фото журналу ВК-1', 'Санстан: зони', 'Санстан: оцінки', 'Санстан: фото', 'Температура котлів', 'Фото вагів', '№ варок у котлах'],
      extraRow: function (d, ctx) {
        const zones = Array.isArray(d.zones) ? d.zones : [];
        const scales = Array.isArray(d.scalePhotos) ? d.scalePhotos : [];
        const journal = d.journalPhoto && d.journalPhoto.data ? ctx.savePhotos([d.journalPhoto], 'VK1') : '';
        const zoneName = function (z) { return String((z && (z.name || z.code)) || '').trim(); };   // 3.7.2: коди зон прибрано
        const zonePhotos = zones.map(function (z, i) {
          if (!z) return '';
          // з 3.4.2 сторінка шле photos[] (до 3); стара — одне photo
          const list = (Array.isArray(z.photos) && z.photos.length ? z.photos : [z.photo])
            .filter(function (p) { return p && p.data; }).slice(0, ZONE_MAX_PHOTOS);
          if (!list.length) return '';
          const code = String(z.code || '').replace(/[^0-9.]/g, '');
          return (zoneName(z) ? zoneName(z) + ': ' : '') + ctx.savePhotos(list, 'Zone_' + (code || (i + 1))).replace(/; /g, ', ');
        }).filter(function (link) { return link; });
        return [
          journal,
          zones.map(zoneName).join('; '),
          zones.map(function (z) { return z.score; }).join('; '),
          zonePhotos.join('; '),
          d.kettleTemps || '',
          scales.map(function (s) {
            return s && s.photo && s.photo.data ? ctx.savePhotos([s.photo], 'Scale_' + String(s.no || '').replace(/\D/g, '')) : '';
          }).filter(function (link) { return link; }).join('; '),
          d.kettleBatches || ''
        ];
      }
    },

    packing: {
      sheet: 'Фасування',
      folder: FOLDERS.PACKING,
      filePrefix: 'Packing',
      fileName: function (d) { return d.sku; },
      subject: function (d) { return 'QC Фасування: ' + d.sku; },
      headers: ['Дата запису', 'Час', 'Контролер', 'Лінія', 'Код продукту', 'ТМ', 'SKU',
                'Партія', 'Вага', 'Герметичність', 'Маркування', 'Зовнішній вигляд',
                'Кришка', 'Коментар', 'Фото'],
      row: function (d, who, photos) {
        return [now_(), d.time, who, d.line, d.productCode, d.tm, d.sku, d.batch, d.weight,
                d.seal, d.print, d.appearance, d.cap, d.comment, photos];
      }
    },

    labeling: {
      sheet: 'Етикетування',
      folder: FOLDERS.LABELING,
      filePrefix: 'Label',
      fileName: function (d) { return d.product; },
      subject: function (d) { return 'QC Етикетка: ' + d.product; },
      headers: ['Дата запису', 'Час', 'Контролер', 'Машина/Лінія', 'ТМ', 'Продукт',
                '№ Завдання', 'Санітарія', 'Дата етикетки', 'Партія', 'Ширина', 'Температура',
                'Нанесення', 'Якість пака', 'Стікер', 'Розкладка', 'Палетування',
                'Коментар', 'Фото'],
      row: function (d, who, photos) {
        // Стара сторінка слала sanitary/checkLabel, сервер читав checkSanit/checkApply —
        // «Санітарія» і «Нанесення» лишались порожні. Приймаємо обидві назви.
        return [now_(), d.time, who, d.machine, d.tm, d.product, d.task,
                pick_(d, ['checkSanit', 'sanitary']),
                d.labelDate, d.batch, d.width, d.temp,
                pick_(d, ['checkApply', 'checkLabel']), d.checkPack,
                d.checkSticker, d.checkLayout, d.checkPallet, d.comment, photos];
      },
      // Розрахунковий термін придатності й партію форма рахує, показує
      // контролеру і дотепер нікуди не писала — вони жили лише в тексті
      // звіту. Саме звірка розрахованого з фактичним на етикетці і є
      // змістом цього контролю, тож зберігаємо їх окремими колонками.
      extra: ['Розрахунковий термін', 'Розрахункова партія'],
      extraRow: function (d) { return [d.calculatedExpiry || '', d.calculatedBatch || '']; }
    },

    hvo_control: {
      sheet: 'HVO',
      folder: FOLDERS.HVO,
      filePrefix: 'HVO',
      fileName: function () { return 'System'; },
      subject: function () { return 'QC Звіт: ХВО'; },
      headers: ['Часова мітка', 'Час', 'Контролер', 'Статус системи', 'Сіль (Бак 1)',
                'Залишок (Бак 1)', 'Сіль (Бак 2)', 'Залишок (Бак 2)', 'Аерація',
                "Ротаметр (М'яка)", 'Ротаметр (Чиста)', 'Жорсткість', 'Залізо',
                'Марганець', 'pH', 'Текст звіту', 'Фото'],
      // Форма надсилала systemStatus, rotPure, hardness, iron, manganese, а
      // сервер читав status, rotClean, hard, fe, mn. Імена не збіглися, і сім
      // показників із 211 записів ніколи не потрапили у свої колонки —
      // заповненими лишались тільки ті чотири, де назви випадково збіглися.
      // Приймаємо обидва варіанти: на планшетах може лишатись стара сторінка.
      row: function (d, who, photos) {
        return [now_(), d.time, who,
                pick_(d, ['status', 'systemStatus']),
                pick_(d, ['salt1']),
                pick_(d, ['rem1', 'remain1', 'saltRemain1']),
                pick_(d, ['salt2']),
                pick_(d, ['rem2', 'remain2', 'saltRemain2']),
                pick_(d, ['aeration']),
                pick_(d, ['rotSoft']),
                pick_(d, ['rotClean', 'rotPure']),
                pick_(d, ['hard', 'hardness']),
                pick_(d, ['fe', 'iron']),
                pick_(d, ['mn', 'manganese']),
                pick_(d, ['ph']),
                d.report, photos];
      }
    },

    sauce_boiling: {
      sheet: 'Варки соусу',
      folder: FOLDERS.SAUCE,
      filePrefix: 'Sauce',
      fileName: function (d) { return d.product; },
      subject: function (d) { return 'QC Варка: ' + d.product; },
      // Варки додатково йдуть технологу постачальника сировини
      mailExtra: 'bas@vsesvit-group.com.ua',
      headers: ['Дата запису', 'Час', 'Контролер', 'Варник', 'Продукт', '№ Завдання',
                'Дата варки', 'Колір', 'Аромат', 'Смак', 'Консистенція', 'Сухі речовини',
                "В'язкість", 'pH', 'Стійкість', 'Коментар', 'Фото'],
      row: function (d, who, photos) {
        return [now_(), d.time, who, d.cook, d.product, d.task, isoToDotted_(d.cookDate),
                d.color, d.aroma, d.taste, d.consist, d.dry, d.visc, d.ph, d.stability,
                d.comment, photos];
      }
    },

    cleaning: {
      sheet: 'Мийки',
      folder: FOLDERS.CLEANING,
      filePrefix: 'Clean',
      fileName: function (d) { return d.equipObj; },
      subject: function (d) { return 'QC Мийка: ' + d.equipObj; },
      headers: ['Дата запису', 'Дата', 'Час', 'Контролер', 'Тип обладнання', 'Тип Мийки',
                "Об'єкт", 'Зовнішній', 'Внутрішній', 'Агрегати', 'Відповідальний',
                'Підпис (Посилання)', 'Фото'],
      row: function (d, who, photos, signature) {
        return [now_(), isoToDotted_(d.date), d.time, who, d.equipType, d.washType,
                d.equipObj, d.ext, d.int, d.agg, d.resp, signature, photos];
      },
      // Підпис зберігається окремим файлом ще до основного запису
      signature: true
    }

  };
}

/** «2026-01-23» → «23.01.2026». Решту лишаємо як є. */
function isoToDotted_(value) {
  const text = String(value || '').trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? match[3] + '.' + match[2] + '.' + match[1] : text;
}

// =========================================================================
//  ЗАПИС
// =========================================================================
const TYPE_ALIASES = { hvo: 'hvo_control', sauce: 'sauce_boiling' };

function writeJournal_(data) {
  const type = String(data.type || '').trim();
  // Старі сторінки звуть розділи інакше: «hvo» і «sauce». Приймаємо обидва.
  const key = TYPE_ALIASES[type] || type;
  const config = journals_()[key];

  if (!config) {
    throw fail_('UNKNOWN_TYPE', 'Невідомий тип запису: ' + (type || '(порожній)'));
  }

  if (SECTIONS.indexOf(key) === -1) {
    // Сторінка звертається не туди. Краще сказати прямо, ніж мовчки
    // записати в чужий журнал або проковтнути.
    throw fail_('WRONG_DEPLOYMENT',
      'Розділ «' + key + '» обслуговує інше розгортання. ' +
      'Це відповідає за: ' + SECTIONS.join(', ') + '.');
  }

  const session = requirePermission_(data, 'writeJournal');

  // Вхідний контроль: приймання з кількома позиціями і одним листом (Incoming.gs)
  if (key === 'incoming') return writeIncoming_(data, session);

  const lock = LockService.getScriptLock();
  // Результат перевіряємо: у старій версії tryLock викликався без перевірки,
  // і при таймауті код виконувався все одно — два одночасні записи могли
  // затерти один одного.
  if (!lock.tryLock(30000)) {
    throw fail_('BUSY', 'Сервер зайнятий іншим записом. Спробуйте ще раз.');
  }

  try {
    const book = dataSpreadsheet_();
    const sheet = ensureSheet_(book, config.sheet, config.headers);

    const colRecordId = ensureColumn_(sheet, 'recordId');
    const colEmpId = ensureColumn_(sheet, 'emp_id');
    const extraCols = (config.extra || []).map(function (name) {
      return ensureColumn_(sheet, name);
    });

    const recordId = String(data.recordId || '').trim();
    if (alreadyWritten_(sheet, recordId, colRecordId)) {
      // Відповідаємо success, щоб клієнт прибрав запис із черги
      logEvent_('info', 'write.duplicate', {
        actor: session.name, section: key, details: 'recordId ' + recordId });
      return { result: 'success', duplicate: true };
    }

    // Ім'я бере сервер із підтвердженої сесії. Клієнт його не надсилає
    // взагалі — тому підписати запис чужим іменем неможливо.
    const who = session.journalName;

    const baseName = fileBaseName_(config.filePrefix, config.fileName(data));
    const blobs = createBlobs_(normalizeFiles_(data), baseName);
    const photos = saveBlobs_(blobs, config.folder);

    let signature = '';
    if (config.signature && data.signature && String(data.signature).indexOf('data:') === 0) {
      const sigBlobs = createBlobs_([{ data: data.signature }],
        fileBaseName_(config.filePrefix + '_Sig', config.fileName(data)));
      signature = saveBlobs_(sigBlobs, config.folder);
    }

    const base = config.row(data, who, photos, signature);

    const row = base.slice();
    const width = Math.max(colRecordId, colEmpId,
      extraCols.length ? Math.max.apply(null, extraCols) : 0);
    while (row.length < width) row.push('');
    row[colRecordId - 1] = recordId;
    row[colEmpId - 1] = session.id;
    // Окремі знімки (журнал ВК-1, зони) — не з блоку «Фото»: лягають у ту саму
    // теку Drive, посилання через «; », і так само йдуть вкладеннями в лист.
    const extraBlobs = [];
    if (config.extraRow) {
      const ctx = {
        savePhotos: function (files, suffix) {
          const made = createBlobs_((files || []).filter(Boolean),
            fileBaseName_(config.filePrefix + '_' + suffix, config.fileName(data)));
          made.forEach(function (b) { extraBlobs.push(b); });
          return saveBlobs_(made, config.folder).replace(/,\n/g, '; ');
        }
      };
      config.extraRow(data, ctx).forEach(function (value, i) {
        if (extraCols[i]) row[extraCols[i] - 1] = value;
      });
    }

    sheet.appendRow(row.map(sheetText_));
    markWritten_(recordId);

    logEvent_('info', 'write.ok', {
      actor: session.name, device: data.deviceId, section: key,
      details: 'фото: ' + (blobs.length + extraBlobs.length) + (recordId ? ', recordId ' + recordId : '') });

    // У листі — і загальні фото звіту, і знімки журналу/зон
    sendMail_(config.subject(data), data.report, blobs.concat(extraBlobs), key, config.mailExtra, config.sheet);

    return { result: 'success', section: key, employee: who };

  } finally {
    lock.releaseLock();
  }
}

/**
 * Форми історично слали і files (масив), і photo (перше фото ще раз).
 * Беремо files; photo лишається запасним варіантом для старих сторінок.
 */
function normalizeFiles_(data) {
  if (data.files && Array.isArray(data.files) && data.files.length) return data.files;
  if (data.photo && String(data.photo).indexOf('data:') === 0) return [{ data: data.photo }];
  return [];
}

/**
 * Номер колонки за заголовком; якщо немає — дописує її в кінець.
 * Шукаємо саме за назвою, а не за кількістю колонок: у «Етикетуванні»
 * після «Фото» лишилися порожні колонки, і рахунок дав би не те місце.
 */
// ---------- чек-лист: здано сьогодні? (3.6.3) ----------
// Стартова сторінка показує ярлик «чек-лист за сьогодні не здано»: ранковий — з 9:00,
// вечірній — з 19:00, обидва до 23:00 або поки звіт не здано. Час рахує сторінка,
// сервер лише каже, які етапи вже є в журналі за сьогоднішню дату (Київ).
const CHECKLIST_STATUS_ROWS = 120;
function handleChecklistStatus_(data) {
  if (SECTIONS.indexOf('checklist') === -1) {
    throw fail_('WRONG_DEPLOYMENT', 'Чек-лист обслуговує розгортання з розділом «checklist». Це відповідає за: ' + SECTIONS.join(', ') + '.');
  }
  const today = Utilities.formatDate(new Date(), TIMEZONE, 'dd.MM.yyyy');
  const out = { result: 'success', version: CODE_VERSION, date: today,
                start: { done: false, at: '', by: '' }, end: { done: false, at: '', by: '' } };
  const sheet = dataSpreadsheet_().getSheetByName(journals_().checklist.sheet);
  if (!sheet || sheet.getLastRow() < 2) return out;
  const last = sheet.getLastRow(), first = Math.max(2, last - CHECKLIST_STATUS_ROWS + 1);
  const values = sheet.getRange(first, 1, last - first + 1, 3).getValues();     // Дата запису, Контролер, Етап
  values.forEach(function (r) {
    const when = cellStr_(r[0]);
    if (when.slice(0, 10) !== today) return;
    const stage = String(r[2] || '').trim();
    const key = stage === 'Початок зміни' ? 'start' : (stage === 'Кінець зміни' ? 'end' : '');
    if (!key || out[key].done) return;
    out[key] = { done: true, at: (when.match(/\d{1,2}:\d{2}/) || [''])[0], by: String(r[1] || '').trim() };
  });
  return out;
}

/** Тіло запиту для журналу подій — без токена сесії, PIN і фото (3.6.1: токен не має лежати в таблиці). */
function redactRequest_(text) {
  return String(text || '')
    .replace(/"(token|pin|secret)"\s*:\s*"[^"]*"/g, '"$1":"…"')
    .replace(/"data"\s*:\s*"data:[^"]{0,40}[^"]*"/g, '"data":"…"');
}

function ensureColumn_(sheet, name) {
  const lastCol = Math.max(1, sheet.getLastColumn());
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];

  for (let i = 0; i < headers.length; i++) {
    if (String(headers[i]).trim() === name) return i + 1;
  }

  let end = headers.length;
  while (end > 0 && String(headers[end - 1]).trim() === '') end--;

  const col = end + 1;
  // Новий аркуш має лише 26 колонок (A–Z). «Вхідний контроль» з колонками
  // U–AD виходить за AA, і getRange за межами сітки кидає помилку — тоді не
  // записався б жоден рядок. Розширюємо сітку перед записом заголовка.
  const max = sheet.getMaxColumns();
  if (col > max) sheet.insertColumnsAfter(max, col - max);
  sheet.getRange(1, col).setValue(name).setFontWeight('bold').setBackground('#e0f2f1');
  return col;
}

// =========================================================================
//  ПЕРЕВІРКА ПІСЛЯ ВСТАНОВЛЕННЯ — запустити з редактора
// =========================================================================
function selfTest() {
  Logger.log('Версія: %s', CODE_VERSION);
  Logger.log(filesLine_());
  if (SECTIONS.indexOf('incoming') !== -1) {
    try {
      const wh = warehouseRecipients_();
      Logger.log('Склад (3.6.0): адрес у аркуші «%s»: %s%s · сторінка «Приймання»: %s', WAREHOUSE_EMAIL_SHEET, wh.length,
        wh.length ? '' : ' — впишіть адреси, інакше «📦 Партії на склад» не надішле лист', boardUrl_());
    } catch (e) { Logger.log('Склад: ✗ %s', e.message); }
    try {
      Logger.log('Партії (3.7.0): наступний внутрішній номер — %s (нумерація %s року, аркуш «%s»)', suggestBatch_() || '?', batchYear_(), RESERVE_SHEET);
    } catch (e) { Logger.log('Партії: ✗ %s', e.message); }
  }
  if (!photoStore_()) {
    Logger.log('Сховище фото: не налаштовано — фото в теках цього акаунта (PHOTO_STORE_URL / PHOTO_STORE_SECRET)');
  } else {
    try {
      const ping = photoStoreCall_({ action: 'ping' });
      const saved = photoStoreCall_({ action: 'save', folder: 'Інше', files: [{ name: 'qc_selftest.txt', mime: 'text/plain', data: Utilities.base64Encode('selfTest ' + now_()) }] });
      const id = saved.files[0].id;
      let readable = '✓';
      try { DriveApp.getFileById(id).getBlob(); } catch (e) { readable = '✗ акаунт не бачить файл — поділіться текою «QC Фото» з ним'; }
      photoStoreCall_({ action: 'trash', ids: [id] });
      Logger.log('Сховище фото: ✓ v%s, %s · читання фото цим акаунтом: %s', ping.version, ping.root, readable);
    } catch (e) {
      Logger.log('Сховище фото: ✗ %s — фото підуть у теки цього акаунта', e.message);
    }
  }
  Logger.log('Виконується від: %s', Session.getEffectiveUser().getEmail());
  Logger.log('Розділи цього розгортання: %s', SECTIONS.join(', '));
  Logger.log('Обслуговує історію: %s', SERVE_HISTORY ? 'так' : 'ні');

  const secret = PropertiesService.getScriptProperties().getProperty('AUTH_SECRET');
  Logger.log('AUTH_SECRET: %s', secret
    ? 'задано, ' + secret.length + ' символів (звірте, що однаковий у всіх трьох проєктах)'
    : '⚠ НЕ ЗАДАНО — буде згенеровано своє, і вхід не працюватиме між проєктами');

  Logger.log('Отримувачі листів: %s', recipients_());
  Logger.log('Залишок поштової квоти: %s адресатів', MailApp.getRemainingDailyQuota());

  try {
    const book = dataSpreadsheet_();
    Logger.log('Таблиця: «%s»', book.getName());
    const all = journals_();
    SECTIONS.forEach(function (key) {
      const sheet = book.getSheetByName(all[key].sheet);
      Logger.log('  %s → «%s»: %s', key, all[key].sheet,
        sheet ? (sheet.getLastRow() - 1) + ' записів' : '⚠ АРКУША НЕМАЄ');
    });
  } catch (error) {
    Logger.log('⚠ Таблиця не відкривається: %s', error);
  }

  // Три доступи, яких найчастіше бракує новому акаунту. Google на всі три
  // відповідає одним і тим самим «You do not have permission…», тому
  // називаємо кожен окремо.
  try {
    const sheet = ensureSheet_(dataSpreadsheet_(), EVENT_SHEET,
      ['Час', 'Вид', 'Подія', 'Хто', 'Пристрій', 'Розділ', 'Деталі', 'Версія']);
    const cell = sheet.getRange(1, 1);
    cell.setValue(cell.getValue());
    Logger.log('Запис у таблицю: ✓ (акаунт має право Редактор)');
  } catch (error) {
    Logger.log('Запис у таблицю: ✗ — QC Data 2.0 поділено з цим акаунтом лише на читання. Потрібно «Редактор». (%s)', error);
  }
  try {
    const dir = SpreadsheetApp.openById(EMPLOYEES_SPREADSHEET_ID);
    Logger.log('Довідник gw-ref: ✓ відкривається («%s»)', dir.getName());
  } catch (error) {
    Logger.log('Довідник gw-ref: ✗ — не поділено з цим акаунтом (досить «Читач»). Без нього не працюють PIN-вхід, варники, контролери. (%s)', error);
  }
  const all2 = journals_();
  SECTIONS.forEach(function (key) {
    const id = all2[key].folder;
    try {
      Logger.log('Тека фото %s: ✓ «%s»', key, DriveApp.getFolderById(id).getName());
    } catch (error) {
      Logger.log('Тека фото %s: ✗ — тека %s не поділена з цим акаунтом (потрібно «Редактор»)', key, id);
    }
  });

  // Drive: справжній запис, а не лише відкриття теки — саме на createFile
  // падав сканер варок («Access denied: DriveApp»). Файл одразу в кошик.
  SECTIONS.forEach(function (key) {
    const id = all2[key].folder;
    try {
      const f = DriveApp.getFolderById(id).createFile(Utilities.newBlob('selfTest ' + now_(), 'text/plain', 'qc_selftest.txt'));
      f.setTrashed(true);
      Logger.log('Запис у теку %s: ✓ (файл створено і прибрано в кошик)', key);
    } catch (error) {
      Logger.log('Запис у теку %s: ✗ %s — перевірте scope drive у маніфесті і що розгортання оновлено після його додавання', key, error);
    }
  });

  // ШІ і черга звірки — лише там, де є вхідний контроль
  if (SECTIONS.indexOf('incoming') !== -1) {
    if (!aiEnabled_()) {
      Logger.log('ШІ: ✗ GEMINI_API_KEY не задано (⚙ Властивості скрипта) — накладні не розпізнаватимуться, черга звірки писатиме «⚠️ помилка ШІ»');
    } else {
      try {
        const r = aiAsk_([{ text: 'Відповідай одним словом: OK' }]);
        Logger.log('ШІ: ✓ модель %s відповіла «%s»', r.model, trimText_(r.text, 20));
      } catch (error) {
        Logger.log('ШІ: ✗ %s', error);
      }
    }
    const triggers = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'processIncomingQueue'; }).length;
    Logger.log('Тригер черги звірки документів: %s', triggers ? '✓ встановлено' : '✗ немає — запустіть installTriggers()');
  }

  const catalog = (typeof buildCatalog_ === 'function') ? buildCatalog_() : null;
  if (!catalog) {
    Logger.log('⚠ Catalog.gs не знайдено — довідники не працюватимуть');
  } else {
    Object.keys(catalog).forEach(function (key) {
      Logger.log('  довідник %s: %s позицій', key, catalog[key].length);
    });
  }
}
