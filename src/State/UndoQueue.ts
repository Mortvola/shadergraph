class UndoQueue {
  queue: (() => void)[] = []
}

export default UndoQueue;
