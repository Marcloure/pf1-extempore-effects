const MODULE_ID = 'pf1-extempore-effects';

const localize = (key) => game.i18n.localize(`${MODULE_ID}.${key}`);
const format = (key, data) => game.i18n.format(`${MODULE_ID}.${key}`, data);

Hooks.once('init', () => {
  game.settings.register(MODULE_ID, 'activate', {
    name: localize('settings.activate.name'),
    hint: localize('settings.activate.hint'),
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
  });

  game.settings.register(MODULE_ID, 'openSheet', {
    name: localize('settings.openSheet.name'),
    hint: localize('settings.openSheet.hint'),
    scope: 'client',
    config: true,
    type: Boolean,
    default: false,
  });

  game.settings.register(MODULE_ID, 'gmOnly', {
    name: localize('settings.gmOnly.name'),
    hint: localize('settings.gmOnly.hint'),
    scope: 'world',
    config: true,
    type: Boolean,
    default: false,
  });
});

const getMessage = (li) => game.messages.get(li?.dataset?.messageId);

const stripHTML = (html) => {
  const div = document.createElement('div');
  div.innerHTML = html ?? '';
  return div.textContent.trim();
};

/** Message content with interactive bits (buttons, scripts) removed. */
const cleanContent = (html) => {
  const div = document.createElement('div');
  div.innerHTML = html ?? '';
  div
    .querySelectorAll('script, button, .card-buttons, .chat-buttons')
    .forEach((el) => el.remove());
  return div.innerHTML.trim();
};

/** The item a message came from, if any (owned item card). */
const getSourceItem = (message) => {
  try {
    const item = message.itemSource;
    if (item) {
      return item;
    }
  } catch (e) {
    /* ignore */
  }
  return null;
};

// Unidentified items must not leak their real name or link to players.
const isHiddenItem = (message) => {
  return message.system?.item?.identified === false && !game.user.isGM;
};

/** Item name as shown on the card (respects identification). */
const getCardItemName = (message, item) => {
  return message.system?.item?.name || item?.name;
};

const UNIT_CONVERSION = {
  turn: { units: 'turn', mult: 1 },
  round: { units: 'round', mult: 1 },
  minute: { units: 'minute', mult: 1 },
  hour: { units: 'hour', mult: 1 },
  day: { units: 'hour', mult: 24 },
  week: { units: 'hour', mult: 24 * 7 },
};

const getSourceAction = (message, item) => {
  try {
    const action = message.actionSource;
    if (action?.duration?.units) {
      return action;
    }
  } catch (e) {
    /* ignore */
  }

  const actions = item?.actions?.contents ?? [...(item?.actions ?? [])];
  return actions.find((a) => UNIT_CONVERSION[a.duration?.units]) ?? null;
};

// Resolved now with the card's CL/SL: inside a buff, @cl would be the buff's own level.
const getBuffDuration = async (message, item) => {
  if (!item) {
    return null;
  }

  if (item.type === 'buff') {
    const { value, units, end } = item.system.duration ?? {};
    if (!units) {
      return null;
    }
    // `end` may not be blank in the buff schema, so only copy it when set
    const copied = { value: value ?? '', units };
    if (end) {
      copied.end = end;
    }
    return copied;
  }

  const action = getSourceAction(message, item);
  const duration = action?.duration;
  const conversion = UNIT_CONVERSION[duration?.units];

  if (!conversion) {
    return null;
  }

  if (conversion.units === 'turn') {
    return { value: '1', units: 'turn' };
  }

  const formula = `${duration.value ?? ''}`.trim();
  if (!formula) {
    return null;
  }

  const rollData = action.getRollData?.() ?? item.getRollData?.() ?? {};

  const cardCL = message.system?.config?.cl;
  if (Number.isFinite(cardCL)) {
    rollData.cl = cardCL;
  }

  const cardSL = message.system?.config?.sl;
  if (Number.isFinite(cardSL)) {
    rollData.sl = cardSL;
  }

  let total;
  try {
    const roll = await pf1.dice.RollPF.safeRoll(formula, rollData);
    total = roll?.total;
  } catch (e) {
    console.warn(`${MODULE_ID} | could not evaluate duration "${formula}"`, e);
  }

  if (!Number.isFinite(total) || total <= 0) {
    return null;
  }

  return {
    value: `${Math.floor(total * conversion.mult)}`,
    units: conversion.units,
  };
};

// item.system.level on a spell is the spell level, not the CL.
const getBuffLevel = (message, item) => {
  const cardCL = message.system?.config?.cl;
  if (Number.isFinite(cardCL)) {
    return cardCL;
  }
  if (item?.type === 'buff' && Number.isFinite(item.system?.level)) {
    return item.system.level;
  }
  return 0;
};

const getBuffName = (message, item) => {
  const itemName = getCardItemName(message, item);
  if (itemName) {
    return itemName;
  }

  const flavor = stripHTML(message.flavor);
  if (flavor) {
    return flavor.slice(0, 100);
  }

  const div = document.createElement('div');
  div.innerHTML = message.content ?? '';
  const heading = div.querySelector('.item-name, h1, h2, h3, h4, header');
  const headingText = heading?.textContent.trim();
  if (headingText) {
    return headingText.slice(0, 100);
  }

  const alias = message.alias || message.speaker?.alias;
  if (alias) {
    return `${alias}: ${localize('defaultName')}`;
  }
  return localize('defaultName');
};

const buildSourceBlock = (message, item) => {
  const speakerActor = ChatMessage.getSpeakerActor(message.speaker);
  let speakerName;
  if (speakerActor) {
    speakerName = `@UUID[${speakerActor.uuid}]{${speakerActor.name}}`;
  } else {
    speakerName = message.alias || message.author?.name || '?';
  }

  const itemName = getCardItemName(message, item);
  let what = localize('sourceMessage');
  if (item && !isHiddenItem(message)) {
    what = `@UUID[${item.uuid}]{${itemName}}`;
  } else if (itemName) {
    what = itemName;
  }

  const when = new Date(message.timestamp).toLocaleString();

  return (
    '<p class="pf1-extempore-source">' +
    `<strong>${localize('source')}:</strong> ${what}` +
    ` — ${localize('postedBy')} ${speakerName} (${when})` +
    '</p>'
  );
};

const createExtemporeBuff = async (message) => {
  let actors = canvas.tokens?.controlled.map((t) => t.actor).filter((a) => a) ?? [];
  if (!actors.length && game.user.character) {
    actors = [game.user.character];
  }
  actors = [...new Set(actors)];
  if (!actors.length) {
    return ui.notifications.warn(localize('errorNoTargets'));
  }

  const item = getSourceItem(message);
  const speakerActor = ChatMessage.getSpeakerActor(message.speaker);

  let body = cleanContent(message.content);
  const flavor = message.flavor?.trim();
  if (flavor && !item) {
    body = `<p><em>${flavor}</em></p>${body}`;
  }

  const defaultImg =
    Item.implementation.getDefaultArtwork?.({ type: 'buff' })?.img ?? 'icons/svg/aura.svg';

  const buffData = {
    name: getBuffName(message, item),
    type: 'buff',
    img: item?.img ?? defaultImg,
    system: {
      subType: 'temp',
      active: game.settings.get(MODULE_ID, 'activate'),
      level: getBuffLevel(message, item),
      description: { value: buildSourceBlock(message, item) + body },
    },
    flags: {
      [MODULE_ID]: {
        source: {
          messageId: message.id,
          messageUuid: message.uuid,
          itemUuid: isHiddenItem(message) ? null : (item?.uuid ?? null),
          itemName: getCardItemName(message, item) ?? null,
          actorUuid: speakerActor?.uuid ?? null,
          speakerAlias: message.alias ?? message.speaker?.alias ?? null,
          authorId: message.author?.id ?? null,
          timestamp: message.timestamp,
        },
      },
    },
  };

  const duration = await getBuffDuration(message, item);
  if (duration) {
    buffData.system.duration = duration;
  }

  const created = [];
  const enabled = [];
  for (const actor of actors) {
    if (!actor.isOwner) {
      ui.notifications.error(format('errorNoPermission', { name: actor.name }));
      continue;
    }

    // PF1 right-click only disables buffs, so reuse a same-named one instead of duplicating.
    const existing = actor.itemTypes.buff.find((b) => b.name === buffData.name);
    if (existing) {
      const updateData = {
        'system.description.value': buffData.system.description.value,
        'system.level': buffData.system.level,
        [`flags.${MODULE_ID}.source`]: buffData.flags[MODULE_ID].source,
        'system.active': true,
      };
      if (buffData.system.duration) {
        updateData['system.duration'] = buffData.system.duration;
      }

      await existing.update(updateData);
      enabled.push(existing);
      continue;
    }

    const [buff] = await actor.createEmbeddedDocuments('Item', [buffData]);
    if (buff) {
      created.push(buff);
    }
  }

  if (created.length) {
    ui.notifications.info(
      format('created', {
        buff: buffData.name,
        actors: created.map((b) => b.actor.name).join(', '),
      }),
    );
  }

  if (enabled.length) {
    ui.notifications.info(
      format('enabled', {
        buff: buffData.name,
        actors: enabled.map((b) => b.actor.name).join(', '),
      }),
    );
  }

  const touched = [...created, ...enabled];
  if (touched.length === 1 && game.settings.get(MODULE_ID, 'openSheet')) {
    touched[0].sheet.render(true);
  }
};

const addContextOption = (_app, options) => {
  options.unshift({
    label: `${MODULE_ID}.contextMenu`,
    icon: '<i class="fa-solid fa-hand-sparkles"></i>',
    visible: (li) => {
      if (game.settings.get(MODULE_ID, 'gmOnly') && !game.user.isGM) {
        return false;
      }

      const message = getMessage(li);
      if (!message) {
        return false;
      }

      return !!(stripHTML(message.content) || stripHTML(message.flavor));
    },
    onClick: (_event, li) => {
      const message = getMessage(li);
      if (message) {
        createExtemporeBuff(message);
      }
    },
  });
};

Hooks.on('getChatMessageContextOptions', addContextOption);

// Expose for macros: game.modules.get('pf1-extempore-effects').api.createExtemporeBuff(message)
Hooks.once('ready', () => {
  game.modules.get(MODULE_ID).api = { createExtemporeBuff };
});
