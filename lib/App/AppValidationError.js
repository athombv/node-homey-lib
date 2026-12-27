'use strict';

// Keep paths relative to the assembled manifest. Only the caller knows which
// project files were used to assemble it.
class AppValidationError extends Error {

  constructor(diagnostics) {
    const messages = diagnostics.map(diagnostic => {
      return diagnostic.message;
    });
    super(messages.join('\n'));
    this.diagnostics = diagnostics;
  }

  static at(code, path, message, driverId) {
    const diagnostic = { code, path, message };
    if (driverId !== undefined) {
      diagnostic.driverId = driverId;
    }

    return new AppValidationError([diagnostic]);
  }

}

module.exports = AppValidationError;
