import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom doesn't implement element scrolling.
if (!Element.prototype.scrollTo) {
  Element.prototype.scrollTo = function scrollTo() {};
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.sessionStorage.clear();
});
