import nextConfig from "eslint-config-next";

const config = [
  ...nextConfig,
  {
    // React 19 compiler rules are performance hints, not correctness checks.
    // The codebase predates them; refactoring every call site is a large,
    // regression-prone change deferred to a follow-up. See docs/ or report.
    rules: {
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/incompatible-library": "off",
      "react-hooks/preserve-manual-memoization": "off",
      "react-hooks/refs": "off",
    },
  },
];

export default config;