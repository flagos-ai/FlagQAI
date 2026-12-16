export function modelFilename(name: string, language?: string) {
  const suffix = language === "python" ? ".py" : ".qasm";
  return name.toLowerCase().endsWith(suffix) ? name : name + suffix;
}
