// components/ui/calendar.tsx
"use client"

import * as React from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { DayPicker } from "react-day-picker"

import { cn } from "@/lib/utils"
import { buttonVariants } from "@/components/ui/button"

export type CalendarProps = React.ComponentProps<typeof DayPicker>

function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  ...props
}: CalendarProps) {
  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      className={cn("p-3 bg-card text-card-foreground", className)}
      classNames={{
        months: "flex flex-col sm:flex-row space-y-4 sm:space-x-4 sm:space-y-0",
        month: "space-y-4",
        caption: "flex justify-center pt-1 relative items-center",
        caption_label: "text-sm font-medium",
        nav: "space-x-1 flex items-center",
        nav_button: cn(
          buttonVariants({ variant: "outline" }),
          "h-7 w-7 bg-transparent p-0 opacity-50 hover:opacity-100 border-input hover:bg-accent hover:text-accent-foreground dark:border-border dark:hover:bg-muted dark:hover:text-muted-foreground"
        ),
        nav_button_previous: "absolute left-1",
        nav_button_next: "absolute right-1",
        table: "w-full border-collapse space-y-1",
        head_row: "flex w-full", // Ensure head_row takes full width
        head_cell: cn(
           // --- FIX: Ensure consistent width and center alignment ---
          "text-muted-foreground rounded-md w-9 font-normal text-[0.8rem] flex items-center justify-center",
          "dark:text-muted-foreground"
        ),
        row: "flex w-full mt-2", // Keep row flex and full width
        cell: cn(
          // --- FIX: Remove relative positioning unless needed for focus, ensure centering ---
          "h-9 w-9 text-center text-sm p-0 focus-within:relative focus-within:z-20", // Centering happens via day's flex
          "[&:has([aria-selected].day-range-end)]:rounded-r-md [&:has([aria-selected].day-outside)]:bg-accent/50 [&:has([aria-selected])]:bg-accent",
          "dark:[&:has([aria-selected].day-outside)]:bg-accent/30 dark:[&:has([aria-selected])]:bg-accent/50",
          "first:[&:has([aria-selected])]:rounded-l-md last:[&:has([aria-selected])]:rounded-r-md"
        ),
        day: cn(
          buttonVariants({ variant: "ghost" }),
           // --- FIX: Make day button a flex container to center its content ---
          "h-9 w-9 p-0 font-normal aria-selected:opacity-100 flex items-center justify-center", // Added flex centering
          "hover:bg-accent hover:text-accent-foreground dark:text-foreground dark:hover:bg-muted dark:hover:text-accent-foreground"
        ),
        day_range_end: "day-range-end",
        day_selected: cn(
          "bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground focus:bg-primary focus:text-primary-foreground",
          "dark:bg-primary dark:text-primary-foreground dark:hover:bg-primary dark:hover:text-primary-foreground dark:focus:bg-primary dark:focus:text-primary-foreground"
        ),
        day_today: cn(
          "bg-accent text-accent-foreground",
          "dark:bg-muted dark:text-foreground"
        ),
        day_outside: cn(
          "day-outside text-muted-foreground opacity-50 aria-selected:bg-accent/50 aria-selected:text-muted-foreground aria-selected:opacity-30",
          "dark:text-muted-foreground/50 dark:aria-selected:bg-accent/10 dark:aria-selected:text-muted-foreground/30"
        ),
        day_disabled: "text-muted-foreground opacity-50 dark:text-muted-foreground/50",
        day_range_middle: cn(
          "aria-selected:bg-accent aria-selected:text-accent-foreground",
          "dark:aria-selected:bg-accent/50 dark:aria-selected:text-foreground"
        ),
        day_hidden: "invisible",
        ...classNames,
      }}
      components={{
        IconLeft: () => <ChevronLeft className="h-4 w-4" />,
        IconRight: () => <ChevronRight className="h-4 w-4" />,
      }}
      {...props}
    />
  )
}
Calendar.displayName = "Calendar"

export { Calendar }