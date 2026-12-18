import {
  AlertCircleIcon,
  BookOpen01Icon,
  CursorPointer01Icon,
  GitBranchIcon,
  MessageQuestionIcon,
} from "@hugeicons/core-free-icons"

export const queueTypes: {
  value: string
  label: string
  description: string
  icon: typeof GitBranchIcon
}[] = [
  { value: "decide", label: "Decide", description: "A choice only you can make", icon: GitBranchIcon },
  { value: "try", label: "Try", description: "A prototype to try", icon: CursorPointer01Icon },
  { value: "read", label: "Read", description: "A report to read", icon: BookOpen01Icon },
  { value: "answer", label: "Answer", description: "A question from an agent", icon: MessageQuestionIcon },
  { value: "red", label: "Red", description: "A failed check", icon: AlertCircleIcon },
]
