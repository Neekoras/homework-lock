// Made-up gradebooks in the shape Canvas sends them, for the fake Canvas and the stand-in worker.
const a = (id, name, points, score, extra = {}) => ({
  id,
  name,
  points_possible: points,
  due_at: extra.due ?? null,
  published: true,
  submission: score === null ? { workflow_state: 'unsubmitted', score: null, ...extra.sub } : { workflow_state: 'graded', score, ...extra.sub },
  ...(extra.mean ? { score_statistics: { mean: extra.mean } } : {}),
})
const soon = (days) => new Date(Date.now() + days * 86_400_000).toISOString()

/** A weighted course: tests 50%, labs 30%, homework 20% with the lowest dropped. */
export const WEIGHTED_COURSE = {
  course: { apply_assignment_group_weights: true, grading_scheme: [{ name: 'A', value: 0.9 }, { name: 'B', value: 0.8 }, { name: 'C', value: 0.7 }, { name: 'D', value: 0.6 }, { name: 'F', value: 0 }] },
  groups: [
    { id: 1, name: 'Tests', group_weight: 50, rules: {}, assignments: [a(101, 'Unit 1 test', 100, 88, { mean: 79 }), a(102, 'Unit 2 test', 100, 93, { mean: 81 }), a(103, 'Final exam', 200, null, { due: soon(12) })] },
    { id: 2, name: 'Labs', group_weight: 30, rules: {}, assignments: [a(201, 'Enzyme lab', 30, 28), a(202, 'Cell respiration lab report', 30, 0, { sub: { missing: true } }), a(203, 'Photosynthesis lab', 30, null, { due: soon(5) })] },
    { id: 3, name: 'Homework', group_weight: 20, rules: { drop_lowest: 1 }, assignments: [a(301, 'Reading notes: Chapter 7', 10, 10), a(302, 'Reading notes: Chapter 8', 10, 4), a(303, 'Reading notes: Chapter 9', 10, 9), a(304, 'Reading notes: Chapter 10', 10, null, { due: soon(3) }), a(305, 'Summer reading check', 10, null, { due: soon(-90) })] },
  ],
}

/** A course graded on total points. */
export const POINTS_COURSE = {
  course: { apply_assignment_group_weights: false },
  groups: [
    { id: 4, name: 'Assignments', group_weight: 0, rules: {}, assignments: [a(401, 'Problem set 1', 40, 36), a(402, 'Problem set 2', 40, 31), a(403, 'Problem set 3', 40, null, { due: soon(4) })] },
    { id: 5, name: 'Quizzes', group_weight: 0, rules: {}, assignments: [a(501, 'Quiz 1', 20, 17), a(502, 'Quiz 2', 20, null, { due: soon(2) })] },
  ],
}

export const sampleFor = (courseId) => (Number(courseId) % 2 ? WEIGHTED_COURSE : POINTS_COURSE)
