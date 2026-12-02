/** A file read as text by the test runner (`import text from "./file.md?raw"`). Tests only. */
declare module "*?raw" {
  const text: string;
  export default text;
}
