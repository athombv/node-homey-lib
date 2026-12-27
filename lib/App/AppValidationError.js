'use strict';

/**
 * @typedef {object} AppValidationDiagnostic
 * @property {string} code
 * @property {string} path Indexed path in the assembled app manifest.
 * @property {string} message
 * @property {string} [driverId]
 */
class AppValidationError extends Error {

  /** @param {AppValidationDiagnostic[]} diagnostics */
  constructor(diagnostics) {
    const messages = diagnostics.map(diagnostic => {
      return diagnostic.message;
    });
    super(messages.join('\n'));
    this.diagnostics = diagnostics;
  }

  /**
   * @param {string} code
   * @param {string} path
   * @param {string} message
   * @param {string} [driverId]
   */
  static at(code, path, message, driverId) {
    const diagnostic = { code, path, message };
    if (driverId !== undefined) {
      diagnostic.driverId = driverId;
    }

    return new AppValidationError([diagnostic]);
  }

  /**
   * Ajv locates missing and unexpected properties at their parent object.
   * @param {{dataPath: string, params: {missingProperty?: string, additionalProperty?: string}}} error
   * @returns {string}
   */
  static schemaPath({ dataPath, params }) {
    const path = dataPath.replace(/^\./, '');
    const property = params.missingProperty === undefined ? params.additionalProperty : params.missingProperty;

    if (property === undefined) {
      return path;
    }

    if (!/^[a-zA-Z_$][\w$]*$/.test(property)) {
      return `${path}[${JSON.stringify(property)}]`;
    }

    return path ? `${path}.${property}` : property;
  }

}

module.exports = AppValidationError;
