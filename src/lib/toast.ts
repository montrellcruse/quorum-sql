import type { Action, Root } from "@radix-ui/react-toast";
import type { ComponentPropsWithoutRef, ReactElement } from "react";

export type ToastProps = ComponentPropsWithoutRef<typeof Root> & {
  variant?: "default" | "destructive" | null;
};

export type ToastActionElement = ReactElement<typeof Action>;
