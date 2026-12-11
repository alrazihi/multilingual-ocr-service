const { LaserficheAdapter } = require("./laserfiche");
const { ExecuraAdapter } = require("./execura");
const { EcmAdapter } = require("./ecm");

module.exports = {
  LaserficheAdapter, ExecuraAdapter, ECMAdapter: EcmAdapter, EcmAdapter,
};
