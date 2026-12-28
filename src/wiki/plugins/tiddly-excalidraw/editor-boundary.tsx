import { Component, type ReactNode } from "react";

/** Reports an error from inside the editor, so that its full-screen layer can be taken away. */
export class EditorBoundary extends Component<
  { onError(error: Error): void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    // Later, because `onError` unmounts the root, which React cannot do while it renders.
    setTimeout(() => this.props.onError(error));
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
