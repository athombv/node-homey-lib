'use strict';

class Scope {

  /**
   * The title of a scope in the locale, falling back to English and then to the scope id. Titles
   * are known for all Homey scopes and for the Athom cloud scopes a third-party client can request.
   *
   * @param {string} scopeId
   * @param {string} [locale]
   * @returns {string}
   */
  static getTitle(scopeId, locale = 'en') {
    // eslint-disable-next-line global-require
    const title = require('../../assets/api/scope-titles.json')[scopeId];

    if (title == null) {
      return scopeId;
    }

    return title[locale] || title.en || scopeId;
  }

}

module.exports = Scope;
