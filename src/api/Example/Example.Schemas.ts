import z from 'zod'

export const ExampleSchema = z.object({
  id: z.number(),
  title: z.string(),
  completed: z.boolean(),
})

export type Example = z.infer<typeof ExampleSchema>
