declare module "*.md?raw" {
  const markdown: string;
  export default markdown;
}

declare module "*?worker" {
  const WorkerConstructor: new () => Worker;
  export default WorkerConstructor;
}
